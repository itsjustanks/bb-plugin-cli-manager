import { PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { reportScript, type ScriptRun } from "./code";
import { messageOf, tokens } from "./text";

export const FIND = "cli_manager_find";
export const CODE = "cli_manager_code";
/** Seconds. BB's own connection to an agent gives up on a call after five minutes. */
const WAIT = 240;

const failed = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true });

const findTool = {
  name: FIND,
  description:
    "Search the tools of the user's connected apps, best match first. Shows how a script calls each one, the input it takes and whether it asks the user first. One exact tool name gives its full description. Then use cli_manager_code.",
  parameters: z.object({
    words: z.string().describe("Words to look for, or one exact tool name"),
    app: z.string().optional().describe("Only look in this app"),
  }),
};
const codeTool = {
  name: CODE,
  description: [
    "Run a short JavaScript that uses the user's connected apps, with each tool as a function: `const { rows } = await app.tool({ page: 1 }); return rows.length`.",
    "Do the whole job in one script. Only what it returns or logs reaches you, so join, filter and count in it. `Promise.all` runs calls together. `return shape(await app.tool({…}))` shows what a tool gives back. There are no files, network or imports.",
    "Nobody checks a tool that runs freely. Send, publish, spend, delete or change live ads only when the user's own request calls for it.",
  ].join("\n"),
  parameters: z.object({
    script: z.string().describe("Plain JavaScript that ends with a return"),
    data: z.string().optional().describe("A file's path, from the workspace folder or the root, or the id of a saved answer. The script gets it as `data`"),
    why: z.string().optional().describe("Needed when a tool asks the user first. One plain sentence for them: what this does and why"),
  }),
};
/** What both take up in a chat that has them. */
export const TOOL_TOKENS = tokens([findTool, codeTool].map(({ parameters, ...tool }) => JSON.stringify({ ...tool, parameters: z.toJSONSchema(parameters) })).join(""));

/** What the `find` and `code` commands do, as tools an agent calls without a shell. */
export function registerTools(
  bb: BbPluginApi,
  { find, code }: {
    find: (words: string, app: string | undefined, threadId: string) => Promise<string>;
    code: (
      given: { script: string; data?: string; why?: string },
      ctx: { threadId: string; signal: AbortSignal },
      options: { wait: number; isTool: true },
    ) => Promise<{ run: ScriptRun; hasAsked: boolean }>;
  },
): void {
  bb.agents.registerTool({
    ...findTool,
    presentation: { label: { pending: "Searching your apps’ tools", completed: "Searched your apps’ tools" } },
    execute: ({ words, app }, { threadId }) => find(words, app, threadId).catch((error: unknown) => failed(explained(error))),
  });

  bb.agents.registerTool({
    ...codeTool,
    presentation: { label: { pending: "Running a script in your apps", completed: "Ran a script in your apps" } },
    async execute(given, ctx) {
      try {
        const { run, hasAsked } = await code(given, ctx, { wait: WAIT, isTool: true });
        const { stdout, stderr } = { stdout: undefined, stderr: undefined, ...reportScript(run, false, true) };
        const text = (stdout ?? stderr!).trimEnd();
        if (!hasAsked) return stderr === undefined ? text : failed(text);
        // The agent has gone on since, maybe with other scripts, and BB wakes it only for a success.
        return `Script ${run.id} (${given.why?.trim()}) ${stderr === undefined ? "finished" : "stopped before the end"}.\n${text}`;
      } catch (error) {
        return failed(explained(error));
      }
    },
  });
}

const explained = (error: unknown) => [messageOf(error), error instanceof PluginCliError ? error.hint : undefined].filter(Boolean).join("\n");
