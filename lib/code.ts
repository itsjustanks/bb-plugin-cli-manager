import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { App } from "./app-store";
import type { CardText, createApprovals } from "./approvals";
import { openBox, type Answer, type BoxMessage } from "./box";
import type { ScriptData } from "./caller-file";
import type { CallOutcome, Session } from "./connection";
import { readJson, writePrivate } from "./files";
import { inputProblem, withDefaults, type Tool } from "./gate";
import type { Decision } from "./inside";
import { brief, clip, firstSentence, messageOf, plainName } from "./text";

const DAY = 24 * 60 * 60_000;
const CALL_TIMEOUT = 5 * 60_000;
/** How long a script may work, not counting the time it waits for the user. */
const WORK_TIME = 10 * 60_000;
const MAX_CALLS = 500;
const AT_ONCE = 4;
export const MAX_INPUT = 40_000;
const MAX_ON_CARD = 50;
/** More than a script can return. */
export const MAX_SAVED = 4_000_000;
const MAX_OPEN = 12;

interface ScriptRun {
  id: string;
  threadId: string | null;
  createdAt: number;
  state: "running" | "waiting" | "done" | "failed";
  text: string;
  /** What it printed on the way. */
  logs?: string;
  /** Approved actions that were sent, with how each went. */
  acted: string[];
}
interface Wanted {
  id: number;
  app: App;
  tool: Tool;
  args: Record<string, unknown>;
  /** Why it asks, what it would run, and what the app says about that. */
  decision: Decision & { reason: string };
}

const unique = (values: string[]) => [...new Set(values)];

/**
 * Runs agent-written scripts. A script can only ask for tools by name, and each
 * call goes through the same rule as `run`: what the user lets run freely runs at
 * once, and anything else waits for them. Actions a script asks for together share one
 * card, which lists every one of them with its exact input.
 */
export function createCode(options: {
  directory: string;
  signal: AbortSignal;
  approvals: ReturnType<typeof createApprovals>;
  apps: (threadId: string | undefined) => App[];
  usable: (id: string, threadId: string | undefined) => App;
  findTool: (app: App, name: string) => Promise<Tool>;
  decide: (app: App, tool: Tool, args: Record<string, unknown>, call: (tool: string, args: Record<string, unknown>) => Promise<CallOutcome>) => Promise<Decision>;
  find: (words: string, app: string | undefined, threadId: string | undefined) => Promise<unknown>;
  session: (app: App, signal: AbortSignal) => Session;
  /** Why something the user approved must not be sent any more, or null. */
  changedSince: (app: App, tool: Tool, args: Record<string, unknown>, shown: Pick<Decision, "basis">, threadId: string) => Promise<string | null>;
  /** Lets these run without asking from now on, because the user said so on the card. */
  allowAlways: (app: App, names: string[]) => void;
  needsUser: (threadId: string | undefined, why: string | undefined, what: string) => { threadId: string; why: string };
  targetOf: (app: App) => string;
  /** What the agent can do about an error, or null when the error says enough. */
  adviceOn: (error: string, threadId: string | undefined) => Promise<string | null>;
  tell: (threadId: string, text: string) => Promise<void>;
}) {
  const { directory, signal, approvals } = options;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const fileOf = (id: string) => join(directory, `${id}.json`);
  const read = (id: string) => (/^[a-z0-9]{8}$/.test(id) ? readJson<ScriptRun>(fileOf(id)) : null);
  const save = (run: ScriptRun) => writePrivate(fileOf(run.id), run);

  // A restart stops every script.
  for (const file of readdirSync(directory)) {
    const run = read(file.replace(/\.json$/, ""));
    if (!run) continue;
    if (run.state === "running" || run.state === "waiting")
      save({ ...run, state: "failed", text: withActed("BB restarted before this script finished.", run.acted) });
    else if (Date.now() - run.createdAt > 30 * DAY) rmSync(fileOf(run.id), { force: true });
  }

  let running = 0;
  function start(script: string, threadId: string | undefined, why: string | undefined, data: ScriptData | undefined) {
    running += 1;
    const run: ScriptRun = { id: randomUUID().slice(0, 8), threadId: threadId ?? null, createdAt: Date.now(), state: "running", text: "", acted: [] };
    save(run);
    const stop = new AbortController();
    const stopped = AbortSignal.any([signal, stop.signal]);
    const sessions = new Map<string, Session>();
    const closeSessions = () => {
      for (const session of sessions.values()) session.close();
      sessions.clear();
    };
    const sessionFor = (app: App) => {
      const open = sessions.get(app.id) ?? options.session(app, stopped);
      sessions.set(app.id, open);
      return open;
    };

    const logs: string[] = [];
    const lookups: Array<() => Promise<void>> = [];
    let wanted: Wanted[] = [];
    /** Tools it already used, so a loop doesn't read the app's whole list every time. */
    const known = new Map<string, Tool>();
    let calls = 0;
    let busy = 0;
    let isOver = false;
    let returned: string | undefined;
    let asking = false;
    let worked = 0;
    let since: number | null = Date.now();
    let end: (result: { state: "done" | "failed"; text: string }) => void = () => {};
    const ended = new Promise<{ state: "done" | "failed"; text: string }>((resolve) => (end = resolve));
    const fail = (text: string) => finish({ state: "failed", text });
    function finish(result: { state: "done" | "failed"; text: string }): void {
      isOver = true;
      end(result);
    }

    const clock = setInterval(() => {
      if (since !== null && worked + Date.now() - since > WORK_TIME) fail(`The script ran for ${WORK_TIME / 60_000} minutes, so it was stopped. Ask for less at a time.`);
    }, 1_000);
    const box = openBox({ script, data, apps: options.apps(threadId).map(({ id }) => id), onMessage: hear, onEnd: fail });
    const stopNow = () => fail("The script was stopped.");
    stopped.addEventListener("abort", stopNow, { once: true });

    function hear(message: BoxMessage): void {
      if (isOver) return;
      switch (message.kind) {
        case "log":
          return void logs.push(message.text);
        case "done":
          returned = message.value ?? (logs.length > 0 ? "" : "The script gave nothing back. End it with `return …`.");
          return settle();
        case "failed":
          return returned === undefined ? fail(message.error) : undefined;
        case "turn":
          return settle(message.answered, message.sleeping);
        default:
          return void take(message);
      }
    }
    const answer = (id: number, given: Answer) => box.answer(id, given);

    async function take(message: Extract<BoxMessage, { kind: "call" | "find" }>): Promise<void> {
      busy += 1;
      try {
        if (++calls > MAX_CALLS) return fail(`The script asked for more than ${MAX_CALLS} calls, so it was stopped. Ask for less at a time.`);
        if (message.kind === "find") return answer(message.id, { value: await options.find(message.words, message.app, threadId) });
        const { id } = message;
        const app = options.usable(message.app, threadId);
        const key = JSON.stringify([app.id, message.tool]);
        const tool = known.get(key) ?? (await options.findTool(app, message.tool));
        known.set(key, tool);
        const args = withDefaults(tool, message.args);
        const problem = inputProblem(tool, args);
        if (problem) throw new Error(`${tool.name}: ${problem}`);
        const decision = await options.decide(app, tool, args, (name, input) => sessionFor(app).call(name, input, CALL_TIMEOUT));
        const { reason } = decision;
        if (reason) return void wanted.push({ id, app, tool, args, decision: { ...decision, reason } });
        lookups.push(async () => {
          try {
            const outcome = await sessionFor(app).call(tool.name, args, CALL_TIMEOUT);
            answer(id, outcome.status === "ok" ? { value: outcome.value } : { error: `${tool.name}: ${outcome.text}` });
          } catch (error) {
            answer(id, { error: messageOf(error) });
          }
        });
      } catch (error) {
        answer(message.id, { error: messageOf(error) });
      } finally {
        busy -= 1;
        pump();
      }
    }

    let looking = 0;
    function pump(): void {
      while (!isOver && returned === undefined && looking < AT_ONCE && lookups.length > 0) {
        looking += 1;
        void lookups.shift()!().finally(() => {
          looking -= 1;
          pump();
        });
      }
      settle();
    }

    let seen = -1;
    let asleep = 0;
    /** Ends a script that is done. Once one can't go on without the user, shows the card. */
    function settle(answered = seen, sleeping = asleep): void {
      seen = answered;
      asleep = sleeping;
      if (isOver || stopped.aborted || asking || busy > 0) return;
      if (returned !== undefined) {
        const skipped = wanted.map(({ decision }) => decision.action).join(", ");
        return finish({ state: "done", text: skipped ? `${returned}\n\nNot run: ${skipped}. The script ended without waiting. Use \`await\`.`.trim() : returned });
      }
      if (looking > 0 || lookups.length > 0 || sleeping > 0 || answered !== box.answers()) return;
      if (wanted.length === 0) return fail("The script is waiting for something that never happens.");
      const { app } = wanted[0]!;
      const together = wanted.filter((entry) => entry.app.id === app.id);
      wanted = wanted.filter((entry) => entry.app.id !== app.id);
      asking = true;
      void askAbout(app, together)
        .catch((error: unknown) => fail(messageOf(error)))
        .finally(() => {
          asking = false;
          settle();
        });
    }

    async function askAbout(app: App, actions: Wanted[]): Promise<void> {
      const names = unique(actions.map(({ decision }) => decision.action));
      const asked = options.needsUser(threadId, why, names.join(", "));
      const input = cardInput(actions);
      // Offered only when it covers everything on the card.
      const toAllow = actions.every(({ decision }) => decision.toAllow.length > 0) ? unique(actions.flatMap(({ decision }) => decision.toAllow)) : [];
      if (actions.length > MAX_ON_CARD || Buffer.byteLength(input) > MAX_INPUT)
        throw new Error(`The script asked for ${actions.length} actions at once. That's too much to show the user in full, so nothing was run. Do fewer at a time.`);

      closeSessions(); // the user may take a day
      known.clear();
      worked += Date.now() - (since ?? Date.now());
      since = null;
      Object.assign(run, { state: "waiting" });
      save(run);
      let outcomes: CallOutcome[] = [];
      const one = actions.length === 1 ? actions[0]! : null;
      const { request } = await approvals.askForScript(
        {
          threadId: asked.threadId,
          appId: app.id,
          tool: one ? one.decision.action : `${actions.length} actions`,
          args: one ? one.args : { actions: actions.map(({ tool, args }) => ({ tool: tool.name, args })) },
          script: run.id,
        },
        app.name,
        {
          heading: one ? `Run this in ${app.name}?` : `Run these ${actions.length} actions in ${app.name}?`,
          reason: unique(actions.map(({ decision }) => decision.reason)).join(". "),
          why: asked.why,
          target: options.targetOf(app),
          action: names.map((name) => (one ? name : `${name} × ${actions.filter(({ decision }) => decision.action === name).length}`)).join(", "),
          input,
          description: one ? clip(one.decision.about, false, 2_000) : describeAll(actions),
          always: toAllow.map(plainName).join(", "),
        } satisfies CardText,
        async (always) => {
          Object.assign(run, { state: "running" });
          since = Date.now();
          outcomes = await act(app, actions, always ? toAllow : [], asked.threadId);
          return sumUp(actions, outcomes);
        },
      );
      if (outcomes.length === 0) return fail(request.text); // a no, or no answer
      for (const [index, { id, tool }] of actions.entries()) {
        const { status, text, value } = outcomes[index]!;
        answer(id, status === "ok" ? { value } : { error: `${tool.name}: ${status === "unknown" ? `${UNCLEAR} ` : ""}${text}` });
      }
    }

    /** Sends what the user approved, in order. */
    async function act(app: App, actions: Wanted[], toAllow: string[], threadId: string): Promise<CallOutcome[]> {
      // Checked before the first one is sent, so a change stops all of them.
      for (const { tool, args, decision } of actions) {
        const problem = await options.changedSince(app, tool, args, decision, threadId);
        if (problem) return actions.map(() => ({ status: "unsent", text: problem }));
      }
      if (stopped.aborted) return actions.map(() => ({ status: "unsent", text: STOPPED }));
      if (toAllow.length > 0) options.allowAlways(app, toAllow);
      const outcomes: CallOutcome[] = [];
      for (const { tool, args, decision } of actions) {
        if (outcomes.some(({ status }) => status === "unknown" || status === "unsent")) {
          outcomes.push({ status: "unsent", text: "Not sent, because the one before it gave no clear answer." });
          continue;
        }
        // The user may switch something off halfway.
        const changed = outcomes.length > 0 ? await options.changedSince(app, tool, args, decision, threadId) : null;
        const problem = stopped.aborted ? STOPPED : changed;
        if (problem) {
          outcomes.push({ status: "unsent", text: problem });
          continue;
        }
        const said = `${decision.action} ${clip(JSON.stringify(args), false, 200, "the card")}`;
        // Saved first, so a restart halfway can't make it look as if nothing was sent.
        const place = run.acted.push(`${said}: ${SAID.unknown}`) - 1;
        save(run);
        const outcome = await sessionFor(app).call(tool.name, args, CALL_TIMEOUT);
        outcomes.push(outcome);
        if (outcome.status === "unsent") run.acted.splice(place, 1);
        else run.acted[place] = `${said}: ${SAID[outcome.status]}`;
        if (!isOver) save(run);
      }
      return outcomes;
    }

    const finished = ended.then(async ({ state, text }) => {
      running -= 1;
      clearInterval(clock);
      stopped.removeEventListener("abort", stopNow);
      box.close();
      stop.abort();
      closeSessions();
      const advice = state === "failed" ? await options.adviceOn(text, threadId).catch(() => null) : null;
      const said = [text, advice].filter(Boolean).join("\n");
      Object.assign(run, {
        state,
        logs: logs.join("\n"),
        text: clip(state === "failed" ? withActed(said, run.acted) : said, false, MAX_SAVED, "a script that returns less"),
      });
      try {
        save(run);
      } catch {
        // A full disk loses the record, not the answer.
      }
      return run;
    });
    return { run, finished, stop: () => stop.abort() };
  }

  /** Runs a script, and reports what it has when `wait` seconds are over. It then carries on by itself. */
  async function runScript(
    script: string,
    ctx: { threadId?: string; signal?: AbortSignal },
    { why, wait, full, data }: { why?: string; wait: number; full: boolean; data?: ScriptData },
  ) {
    if (running >= MAX_OPEN) return { exitCode: 1, stderr: `${running} scripts are still open, some waiting for the user. Try again when one has ended.\n` };
    const { run, finished, stop } = start(script, ctx.threadId, why, data);
    let timer: NodeJS.Timeout | undefined;
    const isFinished = await Promise.race([
      finished.then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), wait * 1000);
        ctx.signal?.addEventListener(
          "abort",
          () => {
            if (run.state === "running" && run.acted.length === 0) stop(); // only lookups so far
            resolve(false);
          },
          { once: true },
        );
      }),
    ]);
    clearTimeout(timer);
    if (!isFinished && run.threadId)
      void finished.then(({ id, state, threadId }) => {
        if (signal.aborted || ctx.signal?.aborted && state === "failed" && run.acted.length === 0) return;
        return options.tell(threadId!, `Script ${id} ${state === "done" ? "finished" : "stopped before the end"}. Read it with \`bb cli-manager result ${id}\`.`);
      });
    return reportScript(run, full);
  }

  /** Saves the answer to a single call, up to `MAX_SAVED`, as if a script had returned it, so nobody has to ask the app twice. */
  function keep(threadId: string | undefined, text: string): string {
    const run: ScriptRun = { id: randomUUID().slice(0, 8), threadId: threadId ?? null, createdAt: Date.now(), state: "done", text, acted: [] };
    save(run);
    return run.id;
  }

  return { runScript, read, keep };
}

const withActed = (text: string, acted: string[]) =>
  acted.length > 0 ? `${text}\n\nAlready sent before it stopped:\n${acted.map((line) => `- ${line}`).join("\n")}\nDon't do these again without checking.` : text;
const SAID = { ok: "done", error: "the app answered with an error", unknown: "sent, but no clear answer" } as const;
const STOPPED = "Not sent, because the script was stopped.";
const UNCLEAR = "It was sent but gave no clear answer, so it may have worked. Check before trying again.";

function cardInput(actions: Wanted[]): string {
  if (actions.length === 1) return JSON.stringify(actions[0]!.args, null, 2);
  return actions.map(({ decision, args }, index) => `${index + 1}. ${decision.action}\n${JSON.stringify(args, null, 2)}`).join("\n\n");
}

function describeAll(actions: Wanted[]): string {
  const abouts = new Map(actions.map(({ decision }) => [decision.action, decision.about]));
  return clip([...abouts].map(([action, about]) => `${action}: ${firstSentence(about)}`).join("\n"), false, 2_000);
}

/** One outcome for the card's record. The worst of them counts. */
function sumUp(actions: Wanted[], outcomes: CallOutcome[]): CallOutcome {
  if (outcomes.length === 1) return outcomes[0]!;
  const worst = (["unknown", "error", "unsent"] as const).find((status) => outcomes.some((outcome) => outcome.status === status));
  const isSent = outcomes.some(({ status }) => status !== "unsent");
  const text = outcomes.map((outcome, index) => `${index + 1}. ${actions[index]!.decision.action}: ${clip(outcome.text, false, 1_000, "the script's own result")}`);
  return { status: worst === "unsent" && isSent ? "error" : (worst ?? "ok"), text: text.join("\n") };
}

export function reportScript({ id, state, text, logs }: ScriptRun, isFull: boolean) {
  if (state === "waiting" || state === "running") {
    const now = state === "waiting" ? "The user has a card in this thread to approve or refuse what it wants to do." : "It is still working.";
    return { exitCode: 0, stdout: `Script ${id} isn't finished. ${now}\nDon't run it again. You will get a message here when it ends, so carry on with other work or end your turn.\n` };
  }
  const answer = state === "done" ? brief(text, id, isFull) : clip(text, isFull, undefined, `\`bb cli-manager result ${id} --full\``);
  const shown = [logs, answer].filter(Boolean).join("\n\n");
  return state === "done" ? { exitCode: 0, stdout: `${shown}\n` } : { exitCode: 1, stderr: `${shown}\n` };
}
