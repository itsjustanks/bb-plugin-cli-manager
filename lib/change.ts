import { z } from "zod";

export const CHANGE_URL = "/api/v1/plugins/cli-manager/http/change";

const key = z.union([
  z.object({ value: z.string(), header: z.string().nullable() }).strict(),
  /** One of the names from `savedKeys`. */
  z.object({ saved: z.string(), header: z.string().nullable() }).strict(),
]);
/** A key the user pasted, or the name of one in Env Catalog. `header` is null for the usual `Authorization: Bearer`. */
export type NewKey = z.infer<typeof key>;

/**
 * What the user can change on the CLI Manager page and beside a chat. These go through a route that
 * only answers the user's own screen, since each one gives agents more or takes
 * something away. An agent uses the `bb cli-manager` command, which asks the user.
 */
export const changeSchema = z.discriminatedUnion("do", [
  // Tells a new install which address the user opens BB at. It never replaces one that is set.
  z.object({ do: z.literal("remember-address") }).strict(),
  z.object({ do: z.literal("add"), name: z.string(), url: z.string(), key: key.optional() }).strict(),
  // Gives an app a key, or another one. Refused when the app doesn't accept it, and then nothing changes.
  z.object({ do: z.literal("set-key"), app: z.string(), key }).strict(),
  z.object({ do: z.literal("remove"), app: z.string() }).strict(),
  z.object({ do: z.literal("refresh"), app: z.string() }).strict(),
  // For one tool, or one action inside a tool. One of the choices that `tools` lists for it.
  z.object({ do: z.literal("rule"), app: z.string(), tool: z.string(), choice: z.enum(["app", "free", "inside", "asks", "off"]) }).strict(),
  // Turns an app on or off for the agents in one chat.
  z.object({ do: z.literal("use-in-chat"), app: z.string(), threadId: z.string(), on: z.boolean() }).strict(),
  // What asks the user in this app. Their choices for single tools stay.
  z.object({ do: z.literal("access"), app: z.string(), access: z.enum(["ask", "risky", "full"]) }).strict(),
  // Lets every tool run freely that the app itself says only looks things up.
  z.object({ do: z.literal("allow-lookups"), app: z.string() }).strict(),
  // Turns one of BB's MCP connections into an app here, and stops chats loading its tools.
  z.object({ do: z.literal("convert"), connection: z.string() }).strict(),
  // Undoes that: the connection goes back to how it was, and the app leaves CLI Manager.
  z.object({ do: z.literal("move-back"), app: z.string() }).strict(),
]);
export type Change = z.infer<typeof changeSchema>;
