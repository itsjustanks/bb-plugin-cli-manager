import { existsSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import type { App, AppAddress, createAppStore } from "./app-store";
import type { createApprovals } from "./approvals";
import { changeSchema, type Change, type NewKey } from "./change";
import { sameAddress, type createConverter } from "./convert";
import type { Overview, PageTool, ToolDetail } from "./contract";
import { APPROVED_ONLY, DIRECTORY } from "./directory";
import { isFromUser } from "./from-user";
import { isOwnLookup, reasonToAsk, type Tool } from "./gate";
import { canBeFree, isInside, isWrapper, ruleOf, rulesInside } from "./inside";
import { firstSentence, messageOf, tokens } from "./text";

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

const INSIDE = "An action that runs inside one of this app's tools.";
const describeWrapper = (tool: Tool, app: App) =>
  ruleOf(tool, app) === "inside"
    ? "This runs other actions. Lookups run freely, and anything else asks you."
    : canBeFree(tool)
      ? "This runs other actions. Switch it on to let lookups run freely. Anything else still asks you."
      : "This can run any action, so it always asks you.";

/** What the CLI Manager page shows, and the changes the user makes there. */
export function servePage(
  bb: BbPluginApi,
  options: {
    apps: ReturnType<typeof createAppStore>;
    approvals: ReturnType<typeof createApprovals>;
    converter: ReturnType<typeof createConverter>;
    savedTools: (app: App) => Tool[] | null;
    refreshTools: (app: App) => Promise<Tool[]>;
    problemWith: (app: App) => string | null;
    /** Drops everything kept under a short name. */
    forget: (id: string) => void;
    needsKey: (app: App) => boolean;
    exampleFor: (app: App) => string | null;
    /** Tries the key first, and saves nothing when the app doesn't accept it. */
    useKey: (app: AppAddress, key: NewKey) => Promise<void>;
    signInUrl: (target: { app: string } | { new: string }) => string;
    knowsAddress: () => boolean;
    rememberAddress: (address: string) => Promise<void>;
    onChange: () => void;
  },
) {
  const { apps, approvals, converter, savedTools } = options;

  /** Leaves out what the user set to ask. Never for a built-in app: somebody went through its tools by hand, and left out the ones that cost something. */
  const lookupsToAllow = (app: App) =>
    app.builtIn ? [] : (savedTools(app) ?? []).filter((tool) => !app.lookups.has(tool.name) && !app.asks.has(tool.name) && (isWrapper(tool) ? canBeFree(tool) : isOwnLookup(tool)));

  async function overview(): Promise<Overview> {
    const { mcp, alsoInMcp, canRead, has } = await converter.connections();
    const known = apps.list().filter((app) => apps.isTheirs(app));
    const isKnown = (url: string) => known.some((app) => sameAddress(app.url, url));
    const offered = [
      ...DIRECTORY.map((app) => ({ ...app, target: { new: app.id } })),
      ...apps.list().filter((app) => !apps.isTheirs(app)).map((app) => ({ ...app, about: app.about ?? "", target: { app: app.id } })),
    ];
    const path = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
    return {
      knowsAddress: options.knowsAddress(),
      apps: known.map((app) => {
        const tools = savedTools(app);
        const count = (rule: string) => tools?.filter((tool) => ruleOf(tool, app) === rule).length ?? 0;
        const toAllow = lookupsToAllow(app);
        const insideToAllow = toAllow.filter(isWrapper).length;
        return {
          id: app.id,
          name: app.name,
          url: app.url,
          host: new URL(app.url).host,
          tools: tools && { total: tools.length, free: count("free"), inside: count("inside") },
          loadTokens: tools && tokens(JSON.stringify(tools.map(({ hints: _hints, ...tool }) => tool))),
          problem: options.problemWith(app),
          login: app.through ? ("bb" as const) : app.key ? ("key" as const) : ("own" as const),
          savedKey: app.key?.saved ?? null,
          needsKey: options.needsKey(app),
          example: options.exampleFor(app),
          lookupsToAllow: toAllow.length - insideToAllow,
          insideToAllow,
          builtIn: app.builtIn,
          alsoInMcp: alsoInMcp.has(app.id),
          signInUrl: options.signInUrl({ app: app.id }),
        };
      }),
      directory: offered
        .filter(({ url }) => !isKnown(url))
        .map(({ id, name, url, about, target }) => ({
          id,
          name,
          host: new URL(url).host,
          about,
          signInUrl: options.signInUrl(target),
          inBb: has(url),
        })),
      approvedOnly: [...APPROVED_ONLY],
      hasBbConnections: canRead,
      mcp,
      commands: READY_COMMANDS.filter(({ command }) => path.some((folder) => existsSync(join(folder, command)))),
      requests: approvals
        .recent(20)
        .map(({ id, threadId, appName, tool, why, createdAt, state }) => ({ id, threadId, appName, tool, why: why ?? "", createdAt, state })),
      guideTokens: tokens(readFileSync(GUIDE, "utf8")),
    };
  }

  function tools(id: string): PageTool[] {
    const app = apps.get(id);
    const own = savedTools(app) ?? [];
    const inside = apps.ruleNames(id).filter((name) => isInside(own, name));
    return [
      ...own.map((tool): PageTool => ({
        name: tool.name,
        summary: firstSentence(tool.description),
        rule: canBeFree(tool) ? ruleOf(tool, app) : "locked",
        runsOthers: isWrapper(tool),
      })),
      ...inside.map((name): PageTool => ({ name, summary: INSIDE, rule: app.lookups.has(name) ? "free" : "asks", runsOthers: false })),
    ].sort((a, b) => a.name.localeCompare(b.name));
  }

  function tool(id: string, name: string): ToolDetail {
    const app = apps.get(id);
    const own = savedTools(app) ?? [];
    const found = own.find((entry) => entry.name === name);
    if (!found && isInside(own, name) && apps.ruleNames(id).includes(name))
      return {
        description: INSIDE,
        reason: app.lookups.has(name) ? null : "You chose to be asked about this one",
        input: "The app describes it when an agent looks it up.",
        command: `bb cli-manager show ${app.id} ${name}`,
      };
    if (!found) throw new PluginCliError(`${app.name} has no tool named "${name}".`);
    const reason = isWrapper(found) ? describeWrapper(found, app) : reasonToAsk(found, app.lookups);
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
      const app = { ...converter.addressFor(change.name, change.url.trim()), name: change.name.trim() };
      const problem = apps.problemWith(app);
      if (problem) throw new Error(problem);
      options.forget(app.id); // whatever an app that had this short name left behind
      if (change.key) {
        await options.useKey(app, change.key);
        return app.id;
      }
      apps.add(app);
      void options.refreshTools(apps.get(app.id)).catch(() => {}); // works at once if it has no login
      return app.id;
    }
    if (change.do === "convert") return await converter.convert(change.connection);
    const app = apps.get(change.app);
    if (change.do === "set-key") {
      if (app.through || app.builtIn) throw new Error(`${app.name} doesn't use a key here.`);
      await options.useKey(app, change.key);
    }
    if (change.do === "remove" || change.do === "move-back") await converter.remove(app);
    if (change.do === "allow-lookups") apps.setRules(app.id, lookupsToAllow(app).map(({ name }) => name), true);
    if (change.do === "refresh") await options.refreshTools(app).catch(() => {}); // the page shows what went wrong
    if (change.do === "rule") {
      const own = savedTools(app) ?? [];
      const found = own.find((entry) => entry.name === change.tool);
      const isInner = isInside(own, change.tool) && apps.ruleNames(app.id).includes(change.tool);
      if (!found && !isInner) throw new Error(`${app.name} has no tool named "${change.tool}".`);
      if (change.free && found && !canBeFree(found)) throw new Error("This can change something, so it always asks.");
      apps.setRules(app.id, [change.tool], change.free, change.free ? [] : rulesInside(own, change.tool, apps.ruleNames(app.id)));
    }
    return null;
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
