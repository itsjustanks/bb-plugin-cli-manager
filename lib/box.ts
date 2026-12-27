import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { ScriptData } from "./caller-file";
import { parse } from "./text";

const BOX = fileURLToPath(new URL("../box.mjs", import.meta.url));
const PACKAGES = ["quickjs-emscripten-core", "@jitl/quickjs-wasmfile-release-sync", "@jitl/quickjs-ffi-types"];
const TURN = 5_000;
/** `box.mjs` keeps to much less. This is for a box that was broken into. */
const MAX_LINE = 5_000_000;
const MAX_TOTAL = 40_000_000;

/** The box runs an agent's code, so nothing it says is taken on trust. */
const message = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("call"), id: z.number(), app: z.string(), tool: z.string(), args: z.record(z.string(), z.unknown()) }),
  z.object({ kind: z.literal("find"), id: z.number(), words: z.string(), app: z.string().optional() }),
  z.object({ kind: z.literal("log"), text: z.string() }),
  z.object({ kind: z.literal("turn"), answered: z.number(), sleeping: z.number() }),
  z.object({ kind: z.literal("done"), value: z.string().nullable() }),
  z.object({ kind: z.literal("failed"), error: z.string() }),
]);
export type BoxMessage = z.infer<typeof message>;
export type Answer = { value: unknown } | { error: string };

const TAKEN = new Set(
  ("apps data find sleep shape console await break case catch class const continue debugger default delete do else enum eval export extends false finally for " +
    "function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try " +
    "typeof undefined var void while with yield arguments async escape unescape globalThis performance").split(" "),
);
const aliasOf = (id: string) => {
  const alias = id.replace(/[^A-Za-z0-9_]/g, "_");
  return /^\d/.test(alias) || TAKEN.has(alias) ? null : alias;
};
/** What a script calls an app: `paid-media` is `paid_media`, and an app named `new` is `apps["new"]`. */
export const nameInScript = (id: string) => aliasOf(id) ?? `apps[${JSON.stringify(id)}]`;

/** The tools a script plainly calls in one app. With the app's name in front, since another app may have a tool by the same name. */
export function toolsCalled(script: string, id: string): Set<string> {
  const names = [nameInScript(id), `apps["${id}"]`, `apps['${id}']`, `apps.${id}`].map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const call = new RegExp(`(?<![\\w$.])(?:${names.join("|")})(?:\\.([\\w$]+)|\\[(["'\`])([^"'\`]+)\\2\\])\\s*\\(`, "g");
  return new Set([...script.matchAll(call)].map(([, plain, , quoted]) => plain ?? quoted!));
}

/** Node's own lock, on top of the box: read its code, and nothing else on this machine. */
function lock(): string[] {
  if (!process.allowedNodeEnvironmentFlags.has("--permission")) return [];
  const { resolve } = createRequire(BOX);
  const folders = PACKAGES.flatMap((name) => {
    try {
      return [resolve(name).replace(/([\\/]node_modules[\\/]).*$/, "$1")];
    } catch {
      return [];
    }
  });
  const readable = new Set([dirname(BOX), ...folders].flatMap((folder) => [folder, realpathSync(folder)]));
  return ["--permission", "--no-warnings", ...[...readable].map((folder) => `--allow-fs-read=${join(folder, "*")}`)];
}

/** Starts a script. `onMessage` hears everything it asks for, then `onEnd` once. */
export function openBox(options: {
  script: string;
  apps: string[];
  data?: ScriptData;
  onMessage: (message: BoxMessage) => void;
  onEnd: (problem: string) => void;
}) {
  const child = spawn(process.execPath, ["--max-old-space-size=256", ...lock(), BOX], {
    cwd: dirname(BOX),
    env: {},
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => (stderr = (stderr + chunk).slice(-1_000)));
  child.stdin.on("error", () => {});
  child.once("error", (error) => options.onEnd(error.message));
  child.once("close", () => options.onEnd(`The box stopped early. ${stderr}`.trim()));
  let line = 0;
  let total = 0;
  child.stdout.on("data", (chunk: Buffer) => {
    const end = chunk.lastIndexOf(10);
    line = end < 0 ? line + chunk.length : chunk.length - end - 1;
    total += chunk.length;
    if (line <= MAX_LINE && total <= MAX_TOTAL) return;
    child.kill("SIGKILL");
    options.onEnd("The script sent more than BB can hold, so it was stopped.");
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    const read = message.safeParse(parse(line));
    if (read.success) options.onMessage(read.data);
    else options.onMessage({ kind: "failed", error: "The box sent something BB doesn't understand." });
  });

  const write = (value: unknown) => child.stdin.write(`${JSON.stringify(value)}\n`);
  let answers = 0;
  write({ script: options.script, apps: options.apps.map((id) => ({ id, alias: aliasOf(id) })), data: options.data, turnMs: TURN });
  return {
    answer(id: number, answer: Answer) {
      answers += 1;
      write({ id, ...answer });
    },
    /** How many answers it was given. A `turn` with the same count has dealt with them all. */
    answers: () => answers,
    close: () => void child.kill("SIGKILL"),
  };
}
