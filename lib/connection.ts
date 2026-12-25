import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { writePrivate } from "./files";
import type { Tool } from "./gate";
import { messageOf, parse } from "./text";

/** An entry of mcporter's `mcpServers` config. */
export type ServerDefinition = Record<string, unknown>;

export interface CallOutcome {
  /** `error`: the app answered with an error. `unknown`: sent, but no clear answer. `unsent`: never sent. */
  status: "ok" | "error" | "unknown" | "unsent";
  text: string;
  /** The answer as data, for a script. */
  value?: unknown;
}
/** One connection that takes many calls. */
export interface Session {
  call(tool: string, args: Record<string, unknown>, timeoutMs: number): Promise<CallOutcome>;
  close(): void;
}

type Job =
  | { op: "list" }
  | { op: "call"; tool: string; args: Record<string, unknown>; timeoutMs: number }
  | { op: "session" }
  | { op: "auth"; timeoutMs: number };

interface WorkerMessage {
  /** Which call of a session this is about. */
  id?: number;
  ready?: boolean;
  ok?: boolean;
  error?: string;
  sent?: boolean;
  authorizationUrl?: string;
  tools?: Tool[];
  result?: { content?: Array<{ type: string; text?: string }>; structuredContent?: unknown; isError?: boolean };
}

const WORKER = fileURLToPath(new URL("../worker.mjs", import.meta.url));

/** `signedOut`: the app answered, but wants a sign-in or another key. */
export class ConnectionError extends Error {
  constructor(
    message: string,
    readonly signedOut: boolean,
  ) {
    super(message);
  }
}

/**
 * Runs mcporter jobs for one app, each in its own process. `home` is private to
 * the app, so no app's sign-in or settings can be used for another.
 */
export function connectTo(options: {
  app: { id: string; name: string; through?: unknown; key?: unknown };
  home: string;
  server: ServerDefinition;
  vaultPassword: () => Promise<string>;
  /** Anything else the worker needs, kept off the disk. */
  secrets: () => Promise<Record<string, string>>;
  signal: AbortSignal;
  /** Called when the app can't be used: `signedOut` when a sign-in would fix it. */
  onProblem: (problem: { signedOut: boolean; text: string }) => void;
}) {
  const { app, home } = options;
  const signInHint = app.through
    ? `BB can't sign in to ${app.name}. The user can fix that in Settings → MCP connections.`
    : app.key
      ? `${app.name} didn't accept its key. Replace it on the CLI Manager page.`
      : `Not signed in to ${app.name}. Run \`bb cli-manager sign-in ${app.id}\`.`;
  function explain(error = `${app.name} did not answer.`): ConnectionError {
    const signedOut = /needs you to sign in|unauthori[sz]ed|\b401\b|oauth|invalid_token|authorization required/i.test(error);
    const text = signedOut ? `${signInHint} (${error})` : error;
    // Only an app that signs in here can be fixed with a sign-in here.
    if (!options.signal.aborted) options.onProblem({ signedOut: signedOut && !app.through && !app.key, text });
    return new ConnectionError(text, signedOut);
  }

  async function work(
    job: Job,
    onMessage: (message: WorkerMessage) => void = () => {},
    signal?: AbortSignal,
    /** Gets the way to send more lines. Without it, the job is all the worker hears. */
    onStart?: (send: (line: object) => void) => void,
  ): Promise<WorkerMessage> {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const configPath = join(home, "mcporter.json");
    const config = {
      imports: [], // otherwise mcporter also loads the Claude, Codex and Cursor servers
      oauthVaultEncryption: "required",
      mcpServers: { app: { ...options.server, lifecycle: "ephemeral" } },
    };
    writePrivate(configPath, config);

    let secrets: Record<string, string>;
    try {
      secrets = await options.secrets();
    } catch (error) {
      return { ok: false, error: messageOf(error) };
    }
    const child = spawn(process.execPath, [WORKER], {
      cwd: home,
      signal: signal ? AbortSignal.any([signal, options.signal]) : options.signal,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        HOME: home,
        XDG_CONFIG_HOME: join(home, "config"),
        XDG_DATA_HOME: join(home, "data"),
        XDG_CACHE_HOME: join(home, "cache"),
        XDG_STATE_HOME: join(home, "state"),
        MCPORTER_VAULT_PASSWORD: await options.vaultPassword(),
        ...secrets,
      },
    });
    const closed = new Promise<void>((resolve) => {
      child.once("close", () => resolve());
      child.once("error", () => resolve());
    });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => (stderr = (stderr + chunk).slice(-2_000)));
    child.stdin.on("error", () => {}); // the close handler reports a dead worker
    child.stdin.write(`${JSON.stringify({ ...job, configPath })}\n`);
    if (onStart) onStart((line) => child.stdin.write(`${JSON.stringify(line)}\n`));
    else child.stdin.end();

    let last: WorkerMessage = {};
    for await (const line of createInterface({ input: child.stdout })) {
      const message = JSON.parse(hide(line, Object.values(secrets))) as WorkerMessage;
      if (message.id === undefined) last = message;
      onMessage(message);
    }
    await closed;
    if (last.ok === undefined)
      last = { ok: false, error: hide(`The worker for ${app.name} stopped early. ${stderr}`.trim(), Object.values(secrets)) };
    return last;
  }

  async function tools(job: Job, onMessage?: (message: WorkerMessage) => void, signal?: AbortSignal): Promise<Tool[]> {
    const message = await work(job, onMessage, signal);
    if (!message.ok || !message.tools) throw explain(message.error);
    return message.tools;
  }

  return {
    listTools: () => tools({ op: "list" }),
    signIn: (timeoutMs: number, onLink: (link: string) => void, signal: AbortSignal) =>
      tools({ op: "auth", timeoutMs }, (message) => message.authorizationUrl && onLink(message.authorizationUrl), signal),
    async call(tool: string, args: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<CallOutcome> {
      let sent = false;
      const message = await work({ op: "call", tool, args, timeoutMs }, (update) => (sent ||= update.sent === true), signal);
      if (message.ok) return outcomeOf(message.result);
      return sent
        ? { status: "unknown", text: message.error ?? "No answer." }
        : { status: "unsent", text: explain(message.error).message };
    },
    session(signal: AbortSignal): Session {
      const stop = new AbortController();
      const waiting = new Map<number, { sent: boolean; settle: (outcome: CallOutcome) => void }>();
      let last = 0;
      let ended: string | undefined;
      const queue: object[] = []; // until it is connected
      const settle = (id: number, outcome: CallOutcome) => {
        waiting.get(id)?.settle(outcome);
        waiting.delete(id);
      };
      let ready = false;
      let write: (line: object) => void = () => {};
      void work(
        { op: "session" },
        (message) => {
          if (message.ready) {
            ready = true;
            for (const line of queue.splice(0)) write(line);
          }
          const call = message.id === undefined ? undefined : waiting.get(message.id);
          if (!call || message.id === undefined) return;
          if (message.sent) call.sent = true;
          else if (message.error !== undefined) settle(message.id, { status: "unknown", text: message.error });
          else settle(message.id, outcomeOf(message.result));
        },
        AbortSignal.any([signal, stop.signal]),
        (line) => (write = line),
      )
        .catch((error: unknown): WorkerMessage => ({ ok: false, error: messageOf(error) }))
        .then(({ error }) => {
          const stopped = signal.aborted || stop.signal.aborted;
          ended = ready || stopped ? (error ?? `The connection to ${app.name} closed.`) : explain(error).message;
          for (const [id, { sent }] of waiting) settle(id, { status: sent ? "unknown" : "unsent", text: ended });
        });
      return {
        call(tool, args, timeoutMs) {
          if (ended !== undefined) return Promise.resolve({ status: "unsent", text: ended });
          const id = ++last;
          return new Promise((resolve) => {
            waiting.set(id, { sent: false, settle: resolve });
            const line = { id, tool, args, timeoutMs };
            if (ready) write(line);
            else queue.push(line);
          });
        },
        close: () => stop.abort(),
      };
    },
  };
}

function outcomeOf(result: WorkerMessage["result"]): CallOutcome {
  const text = resultText(result);
  // The text first when it is data, so a script sees what `run` prints: some apps
  // wrap the same thing in one more layer in `structuredContent`.
  const data = parse(text);
  const value = data && typeof data === "object" ? data : (result?.structuredContent ?? data ?? text);
  return { status: result?.isError ? "error" : "ok", text, value };
}

/** An app may repeat its key, in an error or a result, and agents read this. */
const hide = (text: string, secrets: string[]) =>
  secrets
    .flatMap((secret) => [secret, secret.replace(/^(bearer|basic)\s+/i, "")])
    .flatMap((secret) => [secret, JSON.stringify(secret).slice(1, -1)])
    .filter((secret) => secret.length >= 6) // anything shorter would blank out ordinary text
    .reduce((rest, secret) => rest.replaceAll(secret, "[hidden]"), text);

function resultText(result: WorkerMessage["result"]): string {
  const parts = (result?.content ?? []).map((part) => part.text ?? `[${part.type}]`);
  return parts.length > 0 ? parts.join("\n") : JSON.stringify(result?.structuredContent ?? result ?? null, null, 2);
}
