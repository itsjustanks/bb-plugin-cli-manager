import type { PluginRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

const threadApp = z.object({
  id: z.string(),
  name: z.string(),
  host: z.string(),
  /** How many tools it has, or null when the user has to sign in first. */
  tools: z.number().nullable(),
  /** Whether agents in this thread may use it. */
  on: z.boolean(),
  signInUrl: z.string(),
});
export type ThreadApp = z.infer<typeof threadApp>;

const pageApp = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  host: z.string(),
  /** Null until the app has been reached. */
  tools: z.object({ total: z.number(), free: z.number() }).nullable(),
  /** Roughly what loading every tool into a chat would cost. */
  loadTokens: z.number().nullable(),
  /** Why it can't be reached, when a sign-in would not fix it. */
  problem: z.string().nullable(),
  /** Ships with the plugin, so disconnecting only signs out. */
  builtIn: z.boolean(),
  /** It is also on in BB's MCP connections, where nothing asks the user first. */
  alsoInMcp: z.boolean(),
  signInUrl: z.string(),
});
export type PageApp = z.infer<typeof pageApp>;

const mcpConnection = z.object({
  name: z.string(),
  url: z.string(),
  host: z.string(),
  /** Why it can't become a command, or null. */
  problem: z.string().nullable(),
});
export type McpConnection = z.infer<typeof mcpConnection>;

const readyCommand = z.object({ command: z.string(), name: z.string() });

const pastRequest = z.object({
  id: z.string(),
  threadId: z.string(),
  appName: z.string(),
  tool: z.string(),
  why: z.string(),
  createdAt: z.number(),
  state: z.enum(["waiting", "running", "done", "failed", "not-run", "unknown"]),
});
export type PastRequest = z.infer<typeof pastRequest>;

const overview = z.object({
  /** False until BB knows which address the user opens it at, which signing in needs. */
  knowsAddress: z.boolean(),
  apps: z.array(pageApp),
  /** BB's MCP connections that are not in CLI Manager yet, the ones that can be added first. */
  mcp: z.array(mcpConnection),
  /** Commands already installed on the BB server, which agents use directly. */
  commands: z.array(readyCommand),
  requests: z.array(pastRequest),
  /** Roughly what an agent reads to use every app here. */
  guideTokens: z.number(),
});
export type Overview = z.infer<typeof overview>;

const pageTool = z.object({
  name: z.string(),
  summary: z.string(),
  /** `locked`: the app marks it as changing something, so it always asks. */
  rule: z.enum(["free", "asks", "locked"]),
});
export type PageTool = z.infer<typeof pageTool>;

const toolDetail = z.object({ description: z.string(), reason: z.string().nullable(), input: z.string(), command: z.string() });
export type ToolDetail = z.infer<typeof toolDetail>;

/**
 * What the screens read. Everything here is safe for an agent to call; see `lib/change.ts` for what isn't.
 * It doesn't use the SDK's `defineRpcContract`: an install from GitHub builds the screens without the SDK package.
 */
export const rpcContract = {
  apps: { input: z.object({ threadId: z.string() }).strict(), output: z.object({ apps: z.array(threadApp) }) },
  setOn: { input: z.object({ threadId: z.string(), app: z.string(), on: z.boolean() }).strict(), output: z.null() },
  overview: { input: z.null(), output: overview },
  /** How many requests wait for the user. Every BB screen reads it, so it stays small. */
  waiting: { input: z.null(), output: z.number() },
  tools: { input: z.object({ app: z.string() }).strict(), output: z.object({ tools: z.array(pageTool) }) },
  tool: { input: z.object({ app: z.string(), tool: z.string() }).strict(), output: toolDetail },
} satisfies PluginRpcContract;
