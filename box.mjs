// Runs one agent-written script in a sealed box: QuickJS, a separate JavaScript
// engine compiled to WebAssembly. The script has no files, network, environment
// or Node. All it can do is ask the plugin to call a tool, and the plugin decides.
//
// This process holds no keys either, so there is nothing here to find.
//
// Reads JSON lines on stdin: the script, then answers. Writes JSON lines on stdout.
import { createInterface } from "node:readline";
import variant from "@jitl/quickjs-wasmfile-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";

const MEMORY = 64 * 1024 * 1024;
const STACK = 512 * 1024;
const MAX_SLEEP = 30_000;
const MAX_LOG = 20_000;
const MAX_ARGS = 3_000_000; // a picture, written out as text
const MAX_RESULT = 2_000_000;
const MAX_SENT = 10_000_000;

const emit = (message) => void process.stdout.write(`${JSON.stringify(message)}\n`);
const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const { script, apps, data, turnMs } = JSON.parse((await lines.next()).value);

const vm = (await newQuickJSWASMModuleFromVariant(variant)).newContext();
let deadline = Infinity;
vm.runtime.setMemoryLimit(MEMORY);
vm.runtime.setMaxStackSize(STACK);
vm.runtime.setInterruptHandler(() => Date.now() > deadline);

// Written in the box's own language, so nothing of Node is ever handed over. A
// script may change how these built-ins work, so none of this is trusted: the
// functions in `host` below write every message themselves.
const PRELUDE = `((host, appList, busyText, given, isJson) => {
  const { stringify, parse } = JSON;
  const open = new Map();
  const wait = (id) => new Promise((resolve, reject) => open.set(id, { resolve, reject }));
  const text = (part) => (typeof part === "string" ? part : stringify(part) ?? String(part));
  const isName = (key) => typeof key === "string" && key !== "then" && key !== "toJSON";
  const appCalls = (app) => new Proxy({}, {
    get: (_, tool) => (isName(tool) ? async (args = {}) => wait(host.call(app, tool, stringify(args) ?? "")) : undefined),
  });
  const byId = Object.fromEntries(appList.map(({ id }) => [id, appCalls(id)]));
  const globals = {
    apps: new Proxy(byId, { get: (known, id) => (isName(id) ? (known[id] ??= appCalls(id)) : undefined) }),
    find: async (words, { app = "" } = {}) => wait(host.find(String(words), String(app))),
    sleep: async (ms) => wait(host.sleep(Number(ms) || 0)),
    data: isJson ? parse(given) : given,
    shape: (value, depth = 0) => {
      const isPlain = (entry) => entry === null || typeof entry !== "object";
      if (Array.isArray(value) && value.length <= 20 && value.every(isPlain)) return value.map((entry) => globals.shape(entry, depth));
      if (Array.isArray(value)) return value.length ? [globals.shape(value[0], depth + 1), "× " + value.length] : [];
      if (value && typeof value === "object")
        return depth > 4 ? "{…}" : Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, globals.shape(entry, depth + 1)]));
      return typeof value === "string" && value.length > 40 ? value.slice(0, 40) + "…" : value;
    },
    console: Object.fromEntries(["log", "info", "warn", "error", "debug"].map((level) => [level, (...parts) =>
      host.log(parts.map(text).join(" "))])),
  };
  for (const { id, alias } of appList) if (alias) globals[alias] ??= byId[id];
  Object.assign(globalThis, globals);

  const describe = (error) => {
    if (error?.message === "interrupted") return busyText;
    const line = /script\\.js:(\\d+)/.exec(error?.stack ?? "")?.[1];
    return (error instanceof Error ? error.name + ": " + error.message : String(error)) + (line ? " (line " + line + ")" : "");
  };
  return {
    start: (main) => {
      main().then(
        (value) => (value === undefined ? host.done() : host.done(text(value))),
        (error) => host.failed(describe(error)),
      ).catch((error) => host.failed("The result can't be handed back. " + describe(error)));
    },
    answer: (id, json) => {
      const { value, error } = parse(json);
      const waiting = open.get(id);
      open.delete(id);
      if (error === undefined) waiting?.resolve(value);
      else waiting?.reject(new Error(error));
    },
  };
})`;

const BUSY = `The script kept the box busy for more than ${turnMs / 1000} seconds without a tool call.`;
let answered = 0;
let sleeping = 0;
let logged = 0;
let lastId = 0;
let sent = 0;
const read = (handle) => (handle ? vm.getString(handle) : "");
/** Stops a script that hands over more than BB should have to hold. */
function limit(text, most, what) {
  sent += text.length;
  if (text.length > most) throw new Error(`${what} is too large: ${text.length} characters, and at most ${most} fit.`);
  if (sent > MAX_SENT) throw new Error(`The script has sent more than ${MAX_SENT} characters. Ask for less at a time.`);
  return text;
}
const ask = (message) => {
  lastId += 1;
  emit({ ...message, id: lastId });
  return vm.newNumber(lastId);
};
const answerWith = (id, answer) => step(() => vm.callFunction(controls.answer, vm.undefined, vm.newNumber(id), vm.newString(JSON.stringify(answer))));
const host = vm.newObject();
const functions = {
  call: (app, tool, args) => {
    const input = parseObject(limit(read(args), MAX_ARGS, "That input"));
    if (!input) throw new Error("A tool's input must be one object.");
    return ask({ kind: "call", app: limit(read(app), 200, "That app name"), tool: limit(read(tool), 200, "That tool name"), args: input });
  },
  find: (words, app) => ask({ kind: "find", words: limit(read(words), 500, "That search"), ...(read(app) ? { app: read(app) } : {}) }),
  sleep: (ms) => {
    const id = ++lastId;
    sleeping += 1;
    setTimeout(() => {
      sleeping -= 1;
      answerWith(id, { value: null });
    }, Math.min(Math.max(vm.getNumber(ms) || 0, 0), MAX_SLEEP));
    return vm.newNumber(id);
  },
  log: (text) => {
    const line = read(text).slice(0, Math.max(0, MAX_LOG - logged));
    logged += line.length;
    if (line) emit({ kind: "log", text: line });
  },
  done: (value) => emit({ kind: "done", value: value ? limit(read(value), MAX_RESULT, "The result") : null }),
  failed: (text) => emit({ kind: "failed", error: read(text).slice(0, 5_000) }),
};
for (const [name, run] of Object.entries(functions)) vm.newFunction(name, run).consume((handle) => vm.setProp(host, name, handle));
function parseObject(text) {
  const value = text ? JSON.parse(text) : null;
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

const explain = (error) => {
  const { name, message = String(error), lineNumber, stack = "" } = error && typeof error === "object" ? error : {};
  if (message === "interrupted") return BUSY;
  const line = lineNumber ?? /script\.js:(\d+)/.exec(stack)?.[1];
  return `${name ? `${name}: ` : ""}${message}${line ? ` (line ${line})` : ""}`;
};
function check(result) {
  if (!result.error) return result.value;
  const error = vm.dump(result.error);
  result.error.dispose();
  throw new Error(explain(error));
}
/** Runs a piece of the script until it waits for something, then says so. */
function step(job) {
  deadline = Date.now() + turnMs;
  try {
    check(job()).dispose();
    const jobs = vm.runtime.executePendingJobs();
    if (jobs.error) check(jobs);
  } catch (error) {
    emit({ kind: "failed", error: error.message });
  }
  deadline = Infinity;
  emit({ kind: "turn", answered, sleeping });
}

const appList = check(vm.evalCode(`(${JSON.stringify(apps)})`));
const made = check(vm.callFunction(check(vm.evalCode(PRELUDE, "box.js")), vm.undefined, host, appList, vm.newString(BUSY), data ? vm.newString(data.text) : vm.undefined, data?.kind === "json" ? vm.true : vm.false));
const controls = { start: vm.getProp(made, "start"), answer: vm.getProp(made, "answer") };

let main;
try {
  main = check(vm.evalCode(`(async () => {${script}\n})`, "script.js"));
} catch (error) {
  emit({ kind: "failed", error: error.message });
}
if (main) step(() => vm.callFunction(controls.start, vm.undefined, main));
for await (const line of { [Symbol.asyncIterator]: () => lines }) {
  answered += 1;
  const { id, ...answer } = JSON.parse(line);
  answerWith(id, answer);
}
process.exit(0);
