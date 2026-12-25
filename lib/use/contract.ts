// What the server asks each machine: sizes and names out of its agents' records. No message text ever leaves the machine.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const GROUPS = ["talk", "setup", "work", "skills", "apps", "tools", "unknown"] as const;
const group = z.enum(GROUPS);
export type Group = z.infer<typeof group>;

const row = z.object({ group, name: z.string(), uses: z.number(), loaded: z.number(), used: z.number() });
export type UseRow = z.infer<typeof row>;

const session = z.object({
  /** The agent's own id for the chat, which BB records too. Work it handed to a helper counts as its own. */
  id: z.string(),
  agent: z.enum(["Claude", "Codex"]),
  tokens: z.number(),
  steps: z.number(),
  lastAt: z.number(),
  groups: z.partialRecord(group, z.number()),
});
export type SessionUse = z.infer<typeof session>;

const machineUse = z.object({ tokens: z.number(), cached: z.number(), steps: z.number(), rows: z.array(row), sessions: z.array(session) });
export type MachineUse = z.infer<typeof machineUse>;

export const recordsContract = defineRpcContract({
  read: {
    input: z.object({
      days: z.number().int().min(1).max(30),
      /** Only these chats. Null for all. */
      sessions: z.array(z.string()).nullable(),
      /** Reads for about this long, then answers with what it knows. */
      ms: z.number(),
      /** Apps in CLI Manager, by the name a script uses for them, to tell which one a script called. */
      apps: z.record(z.string(), z.string()),
    }),
    output: z.object({
      /** Bytes that still have to be read, out of `size`. */
      left: z.number(),
      size: z.number(),
      use: machineUse,
    }),
  },
});
