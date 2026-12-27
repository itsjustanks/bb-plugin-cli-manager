import { posix, win32 } from "node:path";
import { PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { messageOf } from "./text";

/** What a script gets as `data`. */
export type ScriptData = { kind: "json" | "text"; text: string };

/** The whole path on the agent's machine, which may be another kind than the one BB runs on. */
const fullPath = (path: string, folder: string | undefined): string | null =>
  folder ? (posix.isAbsolute(folder) ? posix : win32).resolve(folder, path) : posix.isAbsolute(path) || /^([a-z]:[\\/]|\\\\)/i.test(path) ? path : null;

/**
 * Reads a file an agent names in a command. The plugin runs where BB runs, and the agent
 * may work on another machine, so BB fetches the file from the agent's own.
 */
export async function readCallerFile(bb: BbPluginApi, ctx: { cwd?: string; threadId?: string; signal?: AbortSignal }, path: string): Promise<{ text: string; isBinary: boolean }> {
  let wanted = path;
  try {
    const workspace = ctx.threadId ? await workspaceOf(bb, ctx.threadId) : undefined;
    // A tool call doesn't say which folder the agent is in, so its paths start at the workspace.
    const full = fullPath(path, ctx.cwd ?? workspace?.path ?? undefined);
    if (!full) throw new Error("it isn't a full path. Give the whole path, from the root folder.");
    wanted = full;
    const { content, contentEncoding } = await bb.sdk.files.read({
      path: wanted,
      ...(workspace ? { hostId: workspace.hostId } : {}),
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    });
    return { text: content, isBinary: contentEncoding === "base64" };
  } catch (error) {
    throw new PluginCliError(`${wanted} can't be read: ${messageOf(error)}`);
  }
}

async function workspaceOf(bb: BbPluginApi, threadId: string) {
  const { environmentId } = await bb.sdk.threads.get({ threadId });
  // Without this, BB would read the file on its own machine.
  if (!environmentId) throw new Error("this thread has no machine of its own to read files from. Give the script in quotes instead.");
  return await bb.sdk.environments.get({ environmentId });
}

/** A list or an object arrives as itself, and anything else as text. */
export function asData(text: string, name = ""): ScriptData {
  let problem: string;
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object") return { kind: "json", text };
    problem = "it holds one plain value";
  } catch (error) {
    problem = messageOf(error);
  }
  if (/\.json$/i.test(name)) throw new PluginCliError(`${name} isn't a JSON list or object: ${problem}`);
  return { kind: "text", text };
}
