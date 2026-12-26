import type { PluginRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

const threadApp = z.object({
  id: z.string(),
  name: z.string(),
  host: z.string(),
  /** How many tools it has, or null when the user has to sign in first. */
  tools: z.number().nullable(),
  /** It turned a sign-in down, so the user has to give it a key on the CLI Manager page. */
  needsKey: z.boolean(),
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
  /** What asks the user: all but the lookups they allowed, only risky things, or nothing. */
  access: z.enum(["ask", "risky", "full"]),
  /** Null until the app has been reached. `inside`: tools where the action inside each call decides. */
  tools: z.object({ total: z.number(), free: z.number(), inside: z.number(), asks: z.number(), off: z.number() }).nullable(),
  /** Roughly what loading every tool into a chat would cost. */
  loadTokens: z.number().nullable(),
  /** Why it can't be reached, when a sign-in would not fix it. */
  problem: z.string().nullable(),
  /** `bb`: it was converted, and uses the login BB's MCP connections already hold. `key`: it uses a key. `own`: it signs in here. */
  login: z.enum(["own", "bb", "key"]),
  /** Where the key comes from: its name in Env Catalog, or null when it is kept here or there is none. */
  savedKey: z.string().nullable(),
  /** It turned a sign-in down, so the user has to give it a key. */
  needsKey: z.boolean(),
  /** A first request to try, for the apps CLI Manager knows. It only looks something up. */
  example: z.string().nullable(),
  /** Tools that ask now, but that the app itself says only look things up. 0 when the app's access already lets lookups run. */
  lookupsToAllow: z.number(),
  /** Tools that ask now, but run both lookups and changes, so only the lookups can be allowed. */
  insideToAllow: z.number(),
  /** Ships with the plugin, so disconnecting only signs out. */
  builtIn: z.boolean(),
  /** It is also on in BB's MCP connections, where nothing asks the user first. */
  alsoInMcp: z.boolean(),
  signInUrl: z.string(),
});
export type PageApp = z.infer<typeof pageApp>;

/** A well-known app the user can connect by name. It appears among `apps` once the sign-in is done. */
const directoryApp = z.object({
  id: z.string(),
  name: z.string(),
  host: z.string(),
  about: z.string(),
  signInUrl: z.string(),
  /** BB's MCP connections have it already, so it can be converted instead. */
  inBb: z.boolean(),
});
export type DirectoryApp = z.infer<typeof directoryApp>;

const savedKey = z.object({ name: z.string(), service: z.string().nullable() });
export type SavedKey = z.infer<typeof savedKey>;

const mcpConnection = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string(),
  host: z.string(),
  /** Whether any chat loads it now. */
  on: z.boolean(),
  /** How many tools it has, and roughly the chat space they take if an agent loads them all. Null when unknown. */
  size: z.object({ tools: z.number(), tokens: z.number() }).nullable(),
  /** `checking`: its size is being measured. */
  advice: z.enum(["checking", "convert", "keep"]),
  /** Why, in a sentence for the user. */
  why: z.string(),
  /** `one-click`: uses the login BB already has. `sign-in`: the user signs in once afterwards. Null: it can't be converted. */
  convert: z.enum(["one-click", "sign-in"]).nullable(),
});
export type McpConnection = z.infer<typeof mcpConnection>;

const chatHealth = z.object({
  threadId: z.string(),
  title: z.string(),
  /** How often it compacted lately, and the most within any 15 minutes. */
  compactions: z.number(),
  burst: z.number(),
  lastAt: z.number(),
  /** The size at which it compacts, and what filled it at last count, in tokens. Null when the agent doesn't report it. */
  space: z
    .object({
      limit: z.number(),
      conversation: z.number(),
      /** MCP tools that were really loaded. */
      mcp: z.number(),
      /** Everything else that is there before the first message: system prompt, skills, memory files. */
      setup: z.number(),
      /** MCP tools the agent keeps out until it needs them. They take no space. */
      parked: z.number(),
    })
    .nullable(),
  cause: z.enum(["mcp", "setup", "conversation", "unknown"]),
});
export type ChatHealth = z.infer<typeof chatHealth>;

const health = z.object({
  days: z.number(),
  chatsChecked: z.number(),
  /** Chats that compacted at least three times within 15 minutes, worst first. */
  chats: z.array(chatHealth),
});
export type Health = z.infer<typeof health>;

/** A connection kept in an agent's own settings, where BB can't switch it off. */
const outsideConnection = z.object({
  id: z.string(),
  name: z.string(),
  agent: z.string(),
  path: z.string(),
  url: z.string(),
  host: z.string(),
  /** `ready`: it can be added here. `key`: it can too, with its key. `added`: it is here already. */
  state: z.enum(["ready", "key", "added"]),
  /** What to run on that machine to remove the original. */
  remove: z.string().nullable(),
});
const machineSettings = z.object({
  machine: z.string(),
  /** Why it couldn't be read, or null. */
  problem: z.string().nullable(),
  found: z.array(outsideConnection),
});
export type MachineSettings = z.infer<typeof machineSettings>;

const useItem = z.object({
  name: z.string(),
  /** How often agents used it. 0 for text that is only there, such as an instruction file. */
  uses: z.number(),
  /** Tokens of its description, which sits in the chat at every step, used or not. Only skills, connectors and tools have one. */
  loaded: z.number(),
  /** Tokens of the text itself, or of what it was given and gave back. */
  used: z.number(),
});
export type UseItem = z.infer<typeof useItem>;

const useGroup = z.object({
  /**
   * `talk`: messages, summaries, thinking and replies. `setup`: the system prompt and instruction files.
   * `work`: commands and the files they read. `skills`, `apps` (connectors) and `tools` (the agent's and BB's own).
   * `unknown`: what the agent's records don't explain.
   */
  id: z.enum(["talk", "setup", "work", "skills", "apps", "tools", "unknown"]),
  tokens: z.number(),
  /** The largest, then the largest of those that were never used. */
  items: z.array(useItem),
  /** What didn't fit in `items`. */
  more: z.object({ count: z.number(), tokens: z.number() }).nullable(),
  /** Skills, connectors or tools that were described at every step and never used. */
  idle: z.object({ count: z.number(), tokens: z.number() }).nullable(),
});
export type UseGroup = z.infer<typeof useGroup>;

const useSummary = z.object({
  /** Every token the models read. The whole chat is read again at each step, so one text counts many times. */
  tokens: z.number(),
  /** The part they had just read, which providers usually charge far less for. */
  cached: z.number(),
  /** How often a model was asked for its next step. */
  steps: z.number(),
  /** Largest first. */
  groups: z.array(useGroup),
});
export type UseSummary = z.infer<typeof useSummary>;

const chatUse = z.object({
  /** Null for everything that ran outside a BB chat, together. */
  threadId: z.string().nullable(),
  title: z.string(),
  agents: z.array(z.enum(["Claude", "Codex"])),
  tokens: z.number(),
  steps: z.number(),
  lastAt: z.number(),
  /** Largest first. */
  groups: z.array(useGroup.pick({ id: true, tokens: true })),
});
export type ChatUse = z.infer<typeof chatUse>;

/** Whether the agents' records are still being read, and how far that is, from 0 to 1. What is known so far shows meanwhile. */
const reading = z.object({ done: z.boolean(), part: z.number() });

const tokenUse = z.object({
  days: z.number(),
  reading,
  /** Null until something was read, and when no agent ran in these days. */
  total: useSummary.nullable(),
  /** The ones that used the most, largest first. */
  chats: z.array(chatUse),
  moreChats: z.object({ count: z.number(), tokens: z.number() }).nullable(),
  /** Machines that couldn't be read, with the reason. */
  problems: z.array(z.object({ machine: z.string(), text: z.string() })),
});
export type TokenUse = z.infer<typeof tokenUse>;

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
  /** The apps the user has. Empty for somebody new. */
  apps: z.array(pageApp),
  directory: z.array(directoryApp),
  /** Names people will look for, of apps that only let in clients they approved. */
  approvedOnly: z.array(z.string()),
  /** False when BB's MCP connections are switched off, as they are for most people. */
  hasBbConnections: z.boolean(),
  /** BB's MCP connections that are not in CLI Manager yet, the ones worth converting first. */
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
  /** `inside`: it runs other actions, and the action inside each call decides. `off`: no agent can use it. */
  rule: z.enum(["free", "inside", "asks", "off"]),
  /** What the user can pick for it. `app`: the same as the rest of the app, which takes an action off the list. */
  choices: z.array(z.enum(["app", "free", "inside", "asks", "off"])),
  /** It runs other actions, which the user can add to the list by name. */
  runsOthers: z.boolean(),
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
  /** Which chats keep compacting, and why. */
  health: { input: z.null(), output: health },
  /** The same for one chat. Null when it is fine. */
  chat: { input: z.object({ threadId: z.string() }).strict(), output: chatHealth.nullable() },
  /** What the models read in the last days, by skill, connector and so on, over all chats. */
  tokenUse: { input: z.object({ days: z.union([z.literal(7), z.literal(30)]) }).strict(), output: tokenUse, tags: () => ["token-use"] },
  /** The same for one chat, over the last 30 days. */
  chatTokenUse: { input: z.object({ threadId: z.string() }).strict(), output: z.object({ reading, use: useSummary.nullable() }), tags: () => ["token-use"] },
  /** Connections in the agents' own settings, on every machine that is online. Slower, so only read it when asked. */
  outside: { input: z.null(), output: z.object({ machines: z.array(machineSettings) }) },
  /** Names of the keys in the Env Catalog plugin, never their values. Null without that plugin. */
  savedKeys: { input: z.null(), output: z.object({ keys: z.array(savedKey).nullable() }) },
  tools: { input: z.object({ app: z.string() }).strict(), output: z.object({ tools: z.array(pageTool) }) },
  tool: { input: z.object({ app: z.string(), tool: z.string() }).strict(), output: toolDetail },
} satisfies PluginRpcContract;
