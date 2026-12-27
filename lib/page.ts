import { existsSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import type { App, AppAddress, createAppStore, OwnRule } from "./app-store";
import type { createApprovals } from "./approvals";
import { changeSchema, type Change, type NewKey } from "./change";
import { sameAddress, type createConverter } from "./convert";
import type { Overview, PageTool, ToolDetail } from "./contract";
import { APPROVED_ONLY, DIRECTORY } from "./directory";
import { isFromUser } from "./from-user";
import { isOwnLookup, type Tool } from "./gate";
import { canBeFree, canDoAnything, freeRule, insideOf, isInside, isWrapper, ruleOf, rulesInside, setsApart, whyAsks } from "./inside";
import { firstSentence, messageOf, tokens } from "./text";
import { TOOL_TOKENS } from "./tools";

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
const OFF = "You switched this off, so no agent can use it.";
const YOURS = "You chose to be asked about this one.";
function describeWrapper(tool: Tool, app: App, apart: boolean): string {
  const rule = ruleOf(tool, app, apart);
  if (rule === "free") return "This runs other actions, and they all run freely.";
  if (rule === "asks") {
    if (app.asks.has(tool.name)) return YOURS;
    return canBeFree(tool)
      ? "This runs other actions. Pick “Depends on the action” to let lookups run freely. Anything else still asks you."
      : "This can run any action, so it asks you.";
  }
  return {
    lookups: "This runs other actions. Lookups run freely, and anything else asks you.",
    "all but risky": "This runs other actions. Risky ones ask you, and the rest run freely.",
    "all but set apart": "This runs other actions. They run freely, except what you set to ask or off.",
  }[insideOf(tool, app)];
}

/** What the CLI Manager page shows, and the changes the user makes there. */
export function servePage(
  bb: BbPluginApi,
  options: {
    apps: ReturnType<typeof createAppStore>;
    approvals: ReturnType<typeof createApprovals>;
    converter: ReturnType<typeof createConverter>;
    savedTools: (app: App) => Tool[] | null;
    refreshTools: (app: App) => Promise<Tool[]>;
    /** Whether an action with this name can run inside one of the app's tools. Asks the app. */
    hasAction: (app: App, name: string) => Promise<boolean>;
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

  /** Leaves out what the user has a choice for. Never for a built-in app: somebody went through its tools by hand, and left out the ones that cost something. */
  const lookupsToAllow = (app: App) =>
    app.builtIn || app.access !== "ask"
      ? []
      : (savedTools(app) ?? []).filter(
          (tool) => ![app.lookups, app.always, app.asks, app.blocked].some((chosen) => chosen.has(tool.name)) && (isWrapper(tool) ? canBeFree(tool) : isOwnLookup(tool)),
        );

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
        const apart = setsApart(app, tools ?? []);
        const rules = tools?.map((tool) => ruleOf(tool, app, apart)) ?? [];
        const count = (wanted: string) => rules.filter((rule) => rule === wanted).length;
        const toAllow = lookupsToAllow(app);
        const insideToAllow = toAllow.filter(isWrapper).length;
        return {
          id: app.id,
          name: app.name,
          url: app.url,
          host: new URL(app.url).host,
          access: app.access,
          tools: tools && { total: tools.length, free: count("free"), inside: count("inside"), asks: count("asks"), off: count("off") },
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
      guideTokens: TOOL_TOKENS + tokens(readFileSync(GUIDE, "utf8")),
    };
  }

  /** An action inside a tool is only on the list while the user has a choice for it. */
  const chosenInside = (app: App, own: Tool[]) => apps.ruleNames(app.id).filter((name) => isInside(own, name));
  const choiceInside = (app: App, name: string) => (app.blocked.has(name) ? "off" : app.asks.has(name) ? "asks" : "free");

  function choicesFor(tool: Tool, app: App, apart: boolean): PageTool["choices"] {
    // While something inside is set apart, no tool that could run it runs freely as a whole.
    if (!isWrapper(tool)) return apart && canDoAnything(tool) ? ["asks", "off"] : ["free", "asks", "off"];
    const goesByAction = { ask: canBeFree(tool), risky: true, full: apart }[app.access] || ruleOf(tool, app, apart) === "inside";
    return [...(apart ? [] : (["free"] as const)), ...(goesByAction ? (["inside"] as const) : []), "asks", "off"];
  }

  function tools(id: string): PageTool[] {
    const app = apps.get(id);
    const own = savedTools(app) ?? [];
    const apart = setsApart(app, own);
    return [
      ...own.map((tool): PageTool => ({
        name: tool.name,
        summary: firstSentence(tool.description),
        rule: ruleOf(tool, app, apart),
        choices: choicesFor(tool, app, apart),
        runsOthers: isWrapper(tool),
      })),
      ...chosenInside(app, own).map((name): PageTool => ({
        name,
        summary: INSIDE,
        rule: choiceInside(app, name),
        choices: ["app", "free", "asks", "off"],
        runsOthers: false,
      })),
    ].sort((a, b) => a.name.localeCompare(b.name));
  }

  function tool(id: string, name: string): ToolDetail {
    const app = apps.get(id);
    const own = savedTools(app) ?? [];
    const found = own.find((entry) => entry.name === name);
    if (!found && chosenInside(app, own).includes(name))
      return {
        description: INSIDE,
        reason: { off: OFF, asks: YOURS, free: null }[choiceInside(app, name)],
        input: "The app describes it when an agent looks it up.",
        command: `bb cli-manager show ${app.id} ${name}`,
      };
    if (!found) throw new PluginCliError(`${app.name} has no tool named "${name}".`);
    const apart = setsApart(app, own);
    const rule = ruleOf(found, app, apart);
    const reason = rule === "off" ? OFF : isWrapper(found) ? describeWrapper(found, app, apart) : app.asks.has(name) ? YOURS : whyAsks(found, app, apart);
    return {
      description: found.description,
      reason: reason && (reason.endsWith(".") ? reason : `${reason}.`),
      input: JSON.stringify(found.inputSchema ?? {}, null, 2),
      command: `bb cli-manager run ${app.id} ${found.name} --args '{…}'${rule === "asks" || rule === "inside" ? ' --why "…"' : ""}`,
    };
  }

  /** Saves what the user picked for one tool. Letting it run needs no rule when the app's access does that already. */
  async function choose(app: App, name: string, choice: PageTool["choices"][number]): Promise<void> {
    const own = savedTools(app) ?? [];
    const found = own.find((entry) => entry.name === name);
    if (!found && !chosenInside(app, own).includes(name) && !(await options.hasAction(app, name))) throw new Error(`${app.name} has no tool or action named "${name}".`);
    const plain = apps.withoutRule(app.id, name);
    const apart = setsApart(plain, own);
    if (found && !choicesFor(found, plain, apart).includes(choice)) throw new Error(`That can't be picked for ${name}.`);
    if (!found && choice === "inside") throw new Error(`That can't be picked for ${name}.`);
    const isDefault = choice === "app" || (found !== undefined && choice !== "asks" && ruleOf(found, plain, apart) === choice);
    const rule: OwnRule = choice === "free" ? freeRule(found) : choice === "inside" ? "free" : choice === "off" ? "off" : "asks";
    const ended = choice === "asks" || choice === "off" ? rulesInside(own, name, apps.ruleNames(app.id)) : [];
    apps.setRules(app.id, [name], isDefault ? null : rule, ended);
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
    if (change.do === "allow-lookups") apps.setRules(app.id, lookupsToAllow(app).map(({ name }) => name), "free");
    if (change.do === "refresh") await options.refreshTools(app).catch(() => {}); // the page shows what went wrong
    if (change.do === "use-in-chat") apps.setOn(app.id, change.threadId, change.on);
    if (change.do === "access") apps.setAccess([app.id], change.access);
    if (change.do === "rule") await choose(app, change.tool, change.choice);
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
