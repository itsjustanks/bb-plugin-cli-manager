import { z } from "zod";

export const CHANGE_URL = "/api/v1/plugins/cli-manager/http/change";

/**
 * What the user can change on the CLI Manager page. These go through a route that
 * only answers the user's own screen, since each one gives agents more or takes
 * something away. An agent uses the `bb cli-manager` command, which asks the user.
 */
export const changeSchema = z.discriminatedUnion("do", [
  // Tells a new install which address the user opens BB at. It never replaces one that is set.
  z.object({ do: z.literal("remember-address") }).strict(),
  z.object({ do: z.literal("add"), name: z.string(), url: z.string() }).strict(),
  z.object({ do: z.literal("remove"), app: z.string() }).strict(),
  z.object({ do: z.literal("refresh"), app: z.string() }).strict(),
  z.object({ do: z.literal("rule"), app: z.string(), tool: z.string(), free: z.boolean() }).strict(),
]);
export type Change = z.infer<typeof changeSchema>;
