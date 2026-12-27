import { posix, win32 } from "node:path";
import { PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { messageOf } from "./text";

/** What a script gets as `data`. */
export type ScriptData = { kind: "json" | "text"; text: string };

const isAbsolute = (path: string) => posix.isAbsolute(path) || win32.isAbsolute(path);
/** The agent's machine may be another kind than the one BB runs on. */
const within = (folder: string, path: string) => (posix.isAbsolute(folder) ? posix : win32).resolve(folder, path);

/**
 * Reads a file an agent names in a command. The plugin runs where BB runs, and the agent
 * may work on another machine, so BB fetches the file from the agent's own.
 */
export async function readCallerFile(bb: BbPluginApi, ctx: { cwd?: string; threadId?: string; signal?: AbortSignal }, path: string): Promise<{ text: string; isBinary: boolean }> {
  if (!isAbsolute(path) && !ctx.cwd) throw new PluginCliError(`"${path}" isn't a full path.`, { hint: "Give the whole path, from the root folder." });
  const wanted = isAbsolute(path) ? path : within(ctx.cwd!, path);
  try {
    const hostId = ctx.threadId ? await machineOf(bb, ctx.threadId) : undefined;
    const { content, contentEncoding } = await bb.sdk.files.read({ path: wanted, ...(hostId ? { hostId } : {}), ...(ctx.signal ? { signal: ctx.signal } : {}) });
    return { text: content, isBinary: contentEncoding === "base64" };
  } catch (error) {
    throw new PluginCliError(`${wanted} can't be read: ${messageOf(error)}`);
  }
}

async function machineOf(bb: BbPluginApi, threadId: string): Promise<string | undefined> {
  const { environmentId } = await bb.sdk.threads.get({ threadId });
  return environmentId ? (await bb.sdk.environments.get({ environmentId })).hostId : undefined;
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
