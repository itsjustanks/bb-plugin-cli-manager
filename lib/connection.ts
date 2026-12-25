import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { writePrivate } from "./files";
import type { Tool } from "./gate";
import { messageOf } from "./text";

/** An entry of mcporter's `mcpServers` config. */
export type ServerDefinition = Record<string, unknown>;

export interface CallOutcome {
  /** `error`: the app answered with an error. `unknown`: sent, but no clear answer. `unsent`: never sent. */
  status: "ok" | "error" | "unknown" | "unsent";
  text: string;
}

type Job =
  | { op: "list" }
  | { op: "call"; tool: string; args: Record<string, unknown>; timeoutMs: number }
  | { op: "auth"; timeoutMs: number };

interface WorkerMessage {
  ok?: boolean;
  error?: string;
  sent?: boolean;
  authorizationUrl?: string;
  tools?: Tool[];
  result?: { content?: Array<{ type: string; text?: string }>; structuredContent?: unknown; isError?: boolean };
}

const WORKER = fileURLToPath(new URL("../worker.mjs", import.meta.url));

/**
 * Runs mcporter jobs for one app, each in its own process. `home` is private to
 * the app, so no app's sign-in or settings can be used for another.
 */
export function connectTo(options: {
  app: { id: string; name: string; through?: unknown };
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
    : `Not signed in to ${app.name}. Run \`bb cli-manager sign-in ${app.id}\`.`;
  function explain(error = `${app.name} did not answer.`): string {
    const signedOut = /needs you to sign in|unauthori[sz]ed|\b401\b|oauth|invalid_token|authorization required/i.test(error);
    const text = signedOut ? `${signInHint} (${error})` : error;
    // The user fixes a converted app's login in BB, so say so instead of offering a sign-in here.
    if (!options.signal.aborted) options.onProblem({ signedOut: signedOut && !app.through, text });
    return text;
  }

  async function work(
    job: Job,
    onMessage: (message: WorkerMessage) => void = () => {},
    signal?: AbortSignal,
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
    child.stdin.end(JSON.stringify({ ...job, configPath }));

    let last: WorkerMessage = {};
    for await (const line of createInterface({ input: child.stdout })) {
      last = JSON.parse(line) as WorkerMessage;
      onMessage(last);
    }
    await closed;
    return last.ok === undefined ? { ok: false, error: `The worker for ${app.name} stopped early. ${stderr}`.trim() } : last;
  }

  async function tools(job: Job, onMessage?: (message: WorkerMessage) => void, signal?: AbortSignal): Promise<Tool[]> {
    const message = await work(job, onMessage, signal);
    if (!message.ok || !message.tools) throw new Error(explain(message.error));
    return message.tools;
  }

  return {
    listTools: () => tools({ op: "list" }),
    signIn: (timeoutMs: number, onLink: (link: string) => void, signal: AbortSignal) =>
      tools({ op: "auth", timeoutMs }, (message) => message.authorizationUrl && onLink(message.authorizationUrl), signal),
    async call(tool: string, args: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<CallOutcome> {
      let sent = false;
      const message = await work({ op: "call", tool, args, timeoutMs }, (update) => (sent ||= update.sent === true), signal);
      if (message.ok) return { status: message.result?.isError ? "error" : "ok", text: resultText(message.result) };
      return sent
        ? { status: "unknown", text: message.error ?? "No answer." }
        : { status: "unsent", text: explain(message.error) };
    },
  };
}

function resultText(result: WorkerMessage["result"]): string {
  const parts = (result?.content ?? []).map((part) => part.text ?? `[${part.type}]`);
  return parts.length > 0 ? parts.join("\n") : JSON.stringify(result?.structuredContent ?? result ?? null, null, 2);
}
