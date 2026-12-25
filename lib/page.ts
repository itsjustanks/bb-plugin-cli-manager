import { existsSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { App, createAppStore } from "./app-store";
import type { createApprovals } from "./approvals";
import { changeSchema, type Change } from "./change";
import type { McpConnection, Overview, PageTool, ToolDetail } from "./contract";
import { isFromUser } from "./from-user";
import { isMarked, reasonToAsk, type Tool } from "./gate";
import { firstSentence, messageOf } from "./text";

/** Good commands that apps ship themselves. Agents use these directly, so they skip CLI Manager and its card. */
const READY_COMMANDS = [
  { command: "gh", name: "GitHub" },
  { command: "vercel", name: "Vercel" },
  { command: "supabase", name: "Supabase" },
  { command: "wrangler", name: "Cloudflare" },
  { command: "cio", name: "Customer.io" },
  { command: "ntn", name: "Notion" },
  { command: "firecrawl", name: "Firecrawl" },
  { command: "stripe", name: "Stripe" },
  { command: "gcloud", name: "Google Cloud" },
  { command: "aws", name: "AWS" },
];
const GUIDE = fileURLToPath(new URL("../skills/cli-manager/SKILL.md", import.meta.url));

const mcpConnections = z.object({
  connections: z.array(
    z.looseObject({
      name: z.string(),
      url: z.string(),
      enabled: z.boolean(),
      homeProjectId: z.string().nullable(),
      headerNames: z.array(z.string()),
      projects: z.array(z.looseObject({ enabled: z.boolean() })),
    }),
  ),
});

/** A usual rule of thumb: four characters to a token. */
const tokens = (text: string) => Math.round(text.length / 4);
const sameAddress = (left: string, right: string) => URL.canParse(left) && URL.canParse(right) && new URL(left).href === new URL(right).href;

/** What the CLI Manager page shows, and the changes the user makes there. */
export function servePage(
  bb: BbPluginApi,
  options: {
    apps: ReturnType<typeof createAppStore>;
    approvals: ReturnType<typeof createApprovals>;
    savedTools: (app: App) => Tool[] | null;
    refreshTools: (app: App) => Promise<Tool[]>;
    problemWith: (app: App) => string | null;
    signInUrl: (app: App) => string;
    knowsAddress: () => boolean;
    rememberAddress: (address: string) => Promise<void>;
    onChange: () => void;
  },
) {
  const { apps, approvals, savedTools } = options;

  /** Empty when BB's MCP connections are switched off or can't be read. */
  const readMcp = () =>
    bb.sdk.plugins
      .callRpc({ pluginId: "bb--mcp-gateway", method: "connections.list", input: null, outputSchema: mcpConnections })
      .then((result) => mcpConnections.parse(result).connections)
      .catch(() => []);

  async function overview(): Promise<Overview> {
    const connections = await readMcp();
    const known = apps.list();
    const path = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
    return {
      knowsAddress: options.knowsAddress(),
      apps: known.map((app) => {
        const tools = savedTools(app);
        return {
          id: app.id,
          name: app.name,
          url: app.url,
          host: new URL(app.url).host,
          tools: tools && { total: tools.length, free: tools.filter((tool) => !reasonToAsk(tool, app.lookups)).length },
          loadTokens: tools && tokens(JSON.stringify(tools.map(({ hints: _hints, ...tool }) => tool))),
          problem: options.problemWith(app),
          builtIn: app.builtIn,
          alsoInMcp: connections.some(
            ({ url, enabled, projects }) => sameAddress(url, app.url) && (enabled || projects.some((project) => project.enabled)),
          ),
          signInUrl: options.signInUrl(app),
        };
      }),
      mcp: connections
        .filter(({ url }) => URL.canParse(url) && !known.some((app) => sameAddress(app.url, url)))
        .map(({ name, url, homeProjectId, headerNames }): McpConnection => {
          let problem: string | null = null;
          if (headerNames.length > 0) problem = "It uses a key, which CLI Manager can't store yet.";
          else if (homeProjectId) problem = "It belongs to one project, and apps here work in every chat.";
          else if (new URL(url).protocol !== "https:") problem = "Its address doesn't start with https.";
          return { name, url, host: new URL(url).host, problem };
        })
        .sort((a, b) => Number(a.problem !== null) - Number(b.problem !== null)),
      commands: READY_COMMANDS.filter(({ command }) => path.some((folder) => existsSync(join(folder, command)))),
      requests: approvals
        .recent(20)
        .map(({ id, threadId, appName, tool, why, createdAt, state }) => ({ id, threadId, appName, tool, why: why ?? "", createdAt, state })),
      guideTokens: tokens(readFileSync(GUIDE, "utf8")),
    };
  }

  function tools(id: string): PageTool[] {
    const app = apps.get(id);
    return (savedTools(app) ?? [])
      .map((tool): PageTool => ({
        name: tool.name,
        summary: firstSentence(tool.description),
        rule: isMarked(tool) ? "locked" : app.lookups.has(tool.name) ? "free" : "asks",
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function tool(id: string, name: string): ToolDetail {
    const app = apps.get(id);
    const found = savedTools(app)?.find((entry) => entry.name === name);
    if (!found) throw new PluginCliError(`${app.name} has no tool named "${name}".`);
    const reason = reasonToAsk(found, app.lookups);
    return {
      description: found.description,
      reason,
      input: JSON.stringify(found.inputSchema ?? {}, null, 2),
      command: `bb cli-manager run ${app.id} ${found.name} --args '{…}'${reason ? ' --why "…"' : ""}`,
    };
  }

  /** The new app's id, or null for a change to one that exists. */
  async function make(change: Exclude<Change, { do: "remember-address" }>): Promise<string | null> {
    if (change.do === "add") {
      const app = { id: freeId(change.name), name: change.name.trim(), url: change.url.trim() };
      const problem = apps.problemWith(app);
      if (problem) throw new Error(problem);
      apps.add(app);
      void options.refreshTools(apps.get(app.id)).catch(() => {}); // works at once if it has no login
      return app.id;
    }
    const app = apps.get(change.app);
    if (change.do === "remove") apps.remove(app.id);
    if (change.do === "refresh") await options.refreshTools(app).catch(() => {}); // the page shows what went wrong
    if (change.do === "rule") {
      const found = savedTools(app)?.find((entry) => entry.name === change.tool);
      if (!found) throw new Error(`${app.name} has no tool named "${change.tool}".`);
      if (change.free && isMarked(found)) throw new Error(`${app.name} marks this as changing something, so it always asks.`);
      apps.setRules(app.id, [found.name], change.free);
    }
    return null;
  }

  function freeId(name: string): string {
    const words = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 28);
    const base = words.length > 1 ? words : `app-${words || "new"}`;
    const taken = new Set(apps.list().map(({ id }) => id));
    let id = base;
    for (let next = 2; taken.has(id); next += 1) id = `${base}-${next}`;
    return id;
  }

  bb.http.route("POST", "/change", async (context) => {
    if (!isFromUser(bb, context)) return context.json({ error: "Only you can change this, on the CLI Manager page." }, 403);
    const change = changeSchema.safeParse(await context.req.json().catch(() => null));
    if (!change.success) return context.json({ error: "That change isn't valid." }, 400);
    try {
      if (change.data.do === "remember-address") {
        if (!options.knowsAddress()) await options.rememberAddress(context.req.header("origin")!); // isFromUser checked it is there
        options.onChange();
        return context.json({ id: null });
      }
      const id = await make(change.data);
      options.onChange();
      return context.json({ id });
    } catch (error) {
      return context.json({ error: messageOf(error) }, 422);
    }
  });

  return { overview, tools, tool };
}
