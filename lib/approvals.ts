import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { CallOutcome } from "./connection";
import { readJson, writePrivate } from "./files";
import { isFromUser } from "./from-user";
import { stableJson } from "./gate";
import { brief, clip, messageOf, showHidden } from "./text";

export const CARD = "approval";
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CODE_LIFETIME = MINUTE;

/** What the card shows. Everything in it is text the user reads, never code. */
export interface CardPayload {
  [key: string]: string;
  requestId: string;
  /** The question at the top. */
  heading: string;
  /** Why the user is being asked. */
  reason: string;
  /** What the agent says it is for. */
  why: string;
  /** Where it goes: the app and its web address. */
  target: string;
  /** The tool or change, by its exact name. */
  action: string;
  /** The exact input. */
  input: string;
  /** What the app says the tool does. */
  description: string;
  /** What "Always allow" would let run without asking from now on. Empty when the card doesn't offer that. */
  always: string;
}
export type CardText = Omit<CardPayload, "requestId">;

/** What will run. Two requests with the same call in one thread share a card. */
export interface Call {
  threadId: string;
  appId: string;
  tool: string;
  args: Record<string, unknown>;
  /** The script that asks. Its cards are its own, never shared. */
  script?: string;
}

export interface ApprovalRequest extends Call {
  id: string;
  appName: string;
  /** What the agent said it is for. The oldest requests don't have it. */
  why?: string;
  createdAt: number;
  /** `waiting` and `running` are unfinished; the rest are final. */
  state: "waiting" | "running" | "done" | "failed" | "not-run" | "unknown";
  text: string;
}

/** Runs what was approved. `always`: the user also wants it to run without asking from now on. */
type Execute = (always: boolean) => Promise<CallOutcome>;

interface OpenRequest {
  request: ApprovalRequest;
  settled: Promise<{ tellThread: boolean }>;
  /** Commands still connected and waiting for the answer. */
  waiting: number;
  code?: { value: string; expiresAt: number };
}

/** Shows the user a card for each risky call, and runs the call only if they approve it there. */
export function createApprovals(
  bb: BbPluginApi,
  { directory, signal, tell, onChange }: {
    directory: string;
    signal: AbortSignal;
    tell: (threadId: string, text: string) => Promise<unknown>;
    onChange: () => void;
  },
) {
  const open = new Map<string, OpenRequest>();
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const fileOf = (id: string) => join(directory, `${id}.json`);
  const read = (id: string) => (/^[a-z0-9]{8}$/.test(id) ? readJson<ApprovalRequest>(fileOf(id)) : null);
  function update(request: ApprovalRequest, state: ApprovalRequest["state"], text: string): void {
    Object.assign(request, { state, text });
    writePrivate(fileOf(request.id), request);
    if (!signal.aborted) onChange();
  }

  // A restart ends every open card, and may have cut off a running call.
  for (const file of readdirSync(directory)) {
    const request = read(file.replace(/\.json$/, ""));
    if (!request) continue;
    if (request.state === "waiting") update(request, "not-run", "BB restarted before you got an answer. Nothing was run.");
    else if (request.state === "running")
      update(request, "unknown", `BB restarted while this was running. Check ${request.appName} before trying again.`);
    else if (Date.now() - request.createdAt > 30 * DAY) rmSync(fileOf(request.id), { force: true });
  }

  const wantsAlways = (value: unknown) => (value as { always?: unknown } | null)?.always === true;
  function holdsCode(entry: OpenRequest, value: unknown): boolean {
    const given = (value as { decision?: unknown; code?: unknown } | null) ?? {};
    if (given.decision !== "approve" || typeof given.code !== "string" || !entry.code) return false;
    const expected = Buffer.from(entry.code.value);
    const actual = Buffer.from(given.code);
    return entry.code.expiresAt > Date.now() && expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  async function askThenRun(entry: OpenRequest, card: CardText, execute: Execute, stopped: AbortSignal) {
    const { request } = entry;
    const { id: requestId, threadId, tool, appName } = request;
    const shown = Object.fromEntries(Object.entries(card).map(([key, text]) => [key, showHidden(text)])) as CardText;
    const answer = await bb.ui.requestInput(
      {
        threadId,
        rendererId: CARD,
        title: `${appName}: ${tool}`.slice(0, 80),
        payload: { ...shown, requestId } as CardPayload,
        timeoutMs: DAY,
        presentation: { label: { pending: "Waiting for your OK", completed: "Request answered" } },
        describeSubmission: (value) => ({
          title: `${!holdsCode(entry, value) ? "Not approved" : card.always && wantsAlways(value) ? "Always allowed" : "Approved"}: ${tool}`.slice(0, 80),
        }),
      },
      { signal: stopped },
    );

    if (answer.outcome === "cancelled") {
      const said = {
        user: "The user said no. Nothing was run. Don't retry it or look for another way to do it.",
        timeout: "The user didn't answer within a day. Nothing was run.",
      }[answer.reason as string];
      update(request, "not-run", said ?? `The card closed (${answer.reason}). Nothing was run.`);
      return { tellThread: answer.reason === "user" };
    }
    const approved = holdsCode(entry, answer.value);
    entry.code = undefined;
    if (!approved) {
      bb.log.warn(`refused an answer to ${requestId} that did not come from the card`);
      update(request, "not-run", "That answer didn't come from the user's card, so nothing was run. Only the user can approve this.");
      return { tellThread: true };
    }

    update(request, "running", "Approved and running.");
    const { status, text } = await execute(card.always !== "" && wantsAlways(answer.value));
    if (status === "ok") update(request, "done", text);
    else if (status === "error") update(request, "failed", `${appName} answered with an error:\n${text}`);
    else if (status === "unsent") update(request, "not-run", `Approved, but it was never sent, so nothing was run. ${text}`);
    else update(request, "unknown", `It was sent but gave no clear answer, so it may have worked. Check ${appName} before trying again. ${text}`);
    return { tellThread: true };
  }

  /** Opens a card, or joins the one already open for the same call in this thread. It closes when `stopped` aborts. */
  function ask(call: Call, appName: string, card: CardText, execute: Execute, stopped = signal): OpenRequest {
    const key = stableJson(call);
    const existing = open.get(key);
    if (existing) return existing;

    const id = randomUUID().slice(0, 8);
    const request: ApprovalRequest = { id, ...call, appName, why: card.why, createdAt: Date.now(), state: "waiting", text: "Waiting for the user." };
    writePrivate(fileOf(id), request);
    onChange();
    const entry: OpenRequest = { request, waiting: 0, settled: Promise.resolve({ tellThread: false }) };
    open.set(key, entry);
    entry.settled = askThenRun(entry, card, execute, stopped)
      .catch((error: unknown) => {
        try {
          if (request.state === "running")
            update(request, "unknown", `Something broke while it ran. Check ${appName} before trying again. ${messageOf(error)}`);
          else update(request, "not-run", `The card could not be shown, so nothing was run. ${messageOf(error)}`);
        } catch {
          // A full disk loses the record, not the answer.
        }
        return { tellThread: true };
      })
      .finally(() => open.delete(key));
    void entry.settled.then(({ tellThread }) => {
      if (!tellThread || entry.waiting > 0 || signal.aborted) return;
      const said = {
        done: "The user approved it and it ran.",
        failed: `The user approved it, but ${appName} answered with an error.`,
        unknown: "The user approved it, but the outcome is unclear. Check before trying again.",
        "not-run": "Nothing was run.",
        waiting: "",
        running: "",
      }[request.state];
      return tell(call.threadId, `${appName} request ${id} (${call.tool}): ${said} Read it with \`bb cli-manager result ${id}\`.`);
    });
    return entry;
  }

  /** For a script, which waits as long as it takes and tells the thread itself. */
  async function askForScript(call: Call & { script: string }, appName: string, card: CardText, execute: Execute, stopped: AbortSignal) {
    const entry = ask(call, appName, card, execute, stopped);
    entry.waiting += 1;
    await entry.settled;
    return entry;
  }

  /** Waits a while for the answer. The card stays open if this gives up first. */
  async function waitFor(entry: OpenRequest, seconds: number, stopped: AbortSignal | undefined, full: boolean) {
    entry.waiting += 1;
    let timer: NodeJS.Timeout | undefined;
    const answered = await Promise.race([
      entry.settled.then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), seconds * 1000);
        stopped?.addEventListener("abort", () => resolve(false), { once: true });
      }),
    ]);
    clearTimeout(timer);
    // On an answer, stay counted: this command reports it, so no message is sent.
    if (!answered) entry.waiting -= 1;
    return report(entry.request, full);
  }

  // The card fetches a one-time code here, and an approval without it runs
  // nothing. BB lets an agent answer a card from its shell, so an answer alone
  // does not prove the user gave it.
  bb.http.route("POST", "/approval-code", async (context) => {
    if (!isFromUser(bb, context)) return context.json({ error: "Only the card in BB can approve this." }, 403);
    const { requestId } = (await context.req.json().catch(() => ({}))) as { requestId?: unknown };
    const entry = [...open.values()].find(({ request }) => request.id === requestId && request.state === "waiting");
    if (!entry) return context.json({ error: "This request is no longer waiting." }, 404);
    entry.code = { value: randomBytes(24).toString("base64url"), expiresAt: Date.now() + CODE_LIFETIME };
    return context.json({ code: entry.code.value });
  });

  /** The latest requests, newest first. */
  const recent = (limit: number): ApprovalRequest[] =>
    readdirSync(directory)
      .flatMap((file) => read(file.replace(/\.json$/, "")) ?? [])
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);

  return { ask, askForScript, waitFor, read, recent, openRequests: () => [...open.values()].map(({ request }) => request) };
}

/** A request's outcome, as the command prints it. */
export function report({ id, state, text }: ApprovalRequest, isFull: boolean) {
  if (state === "waiting")
    return {
      exitCode: 0,
      stdout:
        `Not run yet. The user has a card in this thread to approve or refuse it. Request ${id}.\n` +
        "Don't run it again. You will get a message here when they answer, so carry on with other work or end your turn.\n",
    };
  if (state === "running")
    return { exitCode: 0, stdout: `Approved and still running. Don't run it again. Check \`bb cli-manager result ${id}\`.\n` };
  if (state === "done") return { exitCode: 0, stdout: `${brief(text, id, isFull)}\n` };
  return { exitCode: 1, stderr: `${clip(text, isFull, undefined, `bb cli-manager result ${id} --full`)}\n` };
}
