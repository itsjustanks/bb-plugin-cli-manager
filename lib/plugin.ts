import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { cliCommand, defineCli, PluginCliError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { createKeyStore, headerValue, KEY_VARIABLE, keyProblem } from "./app-key";
import { ACCESS, createAppStore, MANAGER_ID, newApp, type Access, type App, type AppAddress, type BuiltInApp } from "./app-store";
import { askBbForPass, createBbMcp, type AskForPass } from "./bb-mcp";
import { createApprovals, report, type CardText } from "./approvals";
import type { NewKey } from "./change";
import { asData, readCallerFile, type ScriptData } from "./caller-file";
import { createChatHealth } from "./chat-health";
import { createCode, MAX_INPUT, MAX_SAVED, reportScript } from "./code";
import { nameInScript, toolsCalled } from "./box";
import { ConnectionError, connectTo, type CallOutcome, type ServerDefinition } from "./connection";
import { rpcContract, type ChatHealth } from "./contract";
import { createConverter, sameAddress } from "./convert";
import { APPROVED_ONLY, DIRECTORY } from "./directory";
import { createEnvCatalog } from "./env-catalog";
import { readJson, writePrivate } from "./files";
import { inputProblem, isMarked, withDefaults, WANTS_ASKING, type Tool } from "./gate";
import { canBeFree, createJudge, insideOf, isWrapper, ruleOf, rulesInside, setsApart, switchedOff, whyAsks, type Decision, type Rule } from "./inside";
import { servePage } from "./page";
import { search } from "./search";
import { PAGE_PATH, serveSignIn, signInLink } from "./sign-in";
import { signature } from "./signature";
import { CODE, FIND, registerTools } from "./tools";
import { brief, clip, firstSentence, MAX_OUTPUT, messageOf, plainName } from "./text";
import { createTokenUse, type NameOf } from "./token-use";
import { unknownName, whereIs } from "./whereabouts";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const CALL_TIMEOUT = 5 * 60_000;
const MAX_SCRIPT = 60_000;
/** With a picture in it, written out as text. */
const MAX_DATA = 4_000_000;
/** How long an error may wait for advice about it. */
const ADVICE_TIME = 3_000;
/** How many of the tools it finds `find` shows, and how many of those with their input. */
const SHOWN = 10;
const SHOWN_IN_FULL = 5;
const MANAGER = "CLI Manager";

export function createPlugin(
  builtIn: BuiltInApp[],
  serverFor: (app: App, bbAddress: string) => ServerDefinition,
  forTests: { askForPass?: AskForPass; bbServer?: (slug: string) => ServerDefinition } = {},
) {
  return async function plugin(bb: BbPluginApi): Promise<void> {
    const settings = bb.settings.define({
      bbAddress: {
        type: "string",
        label: "Your BB address",
        description: "Apps send you back here after you sign in. Filled in the first time you open the CLI Manager page.",
        default: "",
      },
      tokenCount: {
        type: "boolean",
        label: "Token count under the message box",
        description: "Shows how many tokens the chat used in the last 30 days, and on what.",
        default: true,
      },
      vaultKey: {
        type: "string",
        secret: true,
        label: "Sign-in encryption key",
        description: "Made automatically. Clearing it signs you out of every app.",
      },
    });
    let knownAddress = String((await settings.get()).bbAddress).trim() || bb.server.experimental_appUrl;
    const bbAddress = () => (knownAddress ?? bb.server.loopbackBaseUrl).replace(/\/+$/, "");

    const lifecycle = new AbortController();
    bb.onDispose(() => lifecycle.abort());
    const { signal } = lifecycle;
    // Read once: BB refuses this call after a reload, when a killed call still has to be recorded.
    const directory = bb.storage.experimental_directory();

    let vaultKey: Promise<string> | undefined;
    const vaultPassword = () =>
      (vaultKey ??= settings.get().then(async (saved) => {
        if (saved.vaultKey) return String(saved.vaultKey);
        const made = randomBytes(32).toString("base64url");
        await settings.experimental_set({ vaultKey: made });
        return made;
      }));
    const tell = (threadId: string, text: string) =>
      bb.sdk.threads
        .send({ threadId, mode: "auto", input: [{ type: "text", text, mentions: [] }] })
        .then(() => true)
        .catch((error: unknown) => {
          bb.log.warn(`could not message ${threadId}: ${messageOf(error)}`);
          return false;
        });

    const showChanges = () => bb.rpc.experimental_invalidateAll();
    /** Why each app that can't be reached can't be, when a sign-in would not fix it. */
    const problems = new Map<string, string>();
    /** Apps that turned a sign-in down. */
    const keyNeeded = new Set<string>();
    const apps = createAppStore(directory, builtIn);
    const mcp = createBbMcp(bb, { askForPass: forTests.askForPass ?? askBbForPass, onChange: showChanges, signal });
    const converter = createConverter({ mcp, apps, refreshTools: (app) => refreshTools(app) });
    const health = createChatHealth(bb, showChanges);
    const tokenUse = createTokenUse(bb, {
      scripts: () => Object.fromEntries(apps.list().map(({ id }) => [nameInScript(id), id])),
      names: namesInRecords,
      onChange: () => bb.rpc.experimental_invalidate(["token-use"]),
      signal,
    });
    /** Whether the user set apart something that runs inside one of the app's tools. */
    const apart = (app: App) => app.asks.size + app.blocked.size > 0 && setsApart(app, savedTools(app)?.tools ?? []);
    const judge = createJudge(apart);
    const approvals = createApprovals(bb, { directory: join(directory, "requests"), signal, tell, onChange: () => showChanges() });
    const keys = createKeyStore(apps.folder, vaultPassword);
    const envCatalog = createEnvCatalog(bb);
    const secretsFor = async (app: App): Promise<Record<string, string>> => {
      if (app.through) return await mcp.pass();
      if (!app.key) return {};
      const value = await (app.key.saved ? envCatalog.read(app.key.saved) : keys.read(app.id));
      return { [KEY_VARIABLE]: headerValue(app.key, value) };
    };
    const connect = (app: App) =>
      connectTo({
        app,
        home: join(apps.folder(app.id), "mcporter"),
        server: app.through ? (forTests.bbServer ?? mcp.server)(app.through.slug) : serverFor(app, bbAddress()),
        vaultPassword,
        secrets: () => secretsFor(app),
        signal,
        onProblem: ({ signedOut, text }) => {
          if (signedOut) rmSync(listFile(app), { force: true }); // so the screens offer a sign-in
          else problems.set(app.id, text);
          showChanges();
        },
      });

    /** Agents' records call a connection by its short name, and an app in CLI Manager by its id. */
    async function namesInRecords(): Promise<NameOf> {
      const connections = new Map((await mcp.list()).connections.map(({ slug, name }) => [slug, name]));
      return ({ group, name }) => {
        if (group !== "apps") return name;
        if (name === "codex_apps") return "Codex’s own connectors";
        const id = /^cli:(.+)/.exec(name)?.[1];
        return id ? `CLI Manager · ${apps.list().find((app) => app.id === id)?.name ?? id}` : (connections.get(name) ?? name);
      };
    }

    const exampleFor = (app: App) => app.example ?? DIRECTORY.find(({ url }) => sameAddress(url, app.url))?.example ?? null;

    /** Connects an app with a key, or changes its key. The app has to accept it first. */
    async function useKey(address: AppAddress, given: NewKey): Promise<void> {
      const key = { header: given.header?.trim() || null, saved: "saved" in given ? given.saved : null };
      const value = "saved" in given ? await envCatalog.read(given.saved) : given.value.trim();
      const problem = keyProblem(value, key.header);
      if (problem) throw new Error(problem);
      const app = newApp({ ...address, key });
      const isNew = !apps.list().some(({ id }) => id === app.id);
      const home = join(apps.folder(app.id), "key-check");
      try {
        const tools = await connectTo({
          app,
          home,
          server: serverFor(app, bbAddress()),
          vaultPassword,
          secrets: async () => ({ [KEY_VARIABLE]: headerValue(key, value) }),
          signal,
          onProblem: () => {},
        }).listTools();
        if (key.saved) keys.forget(app.id);
        else await keys.save(app.id, value);
        if (isNew) apps.add({ id: app.id, name: app.name, url: app.url, key });
        else apps.setKey(app.id, key);
        rmSync(join(apps.folder(app.id), "mcporter"), { recursive: true, force: true }); // an old sign-in
        saveTools(app, tools);
      } catch (error) {
        if (isNew) apps.remove(app.id);
        if (error instanceof ConnectionError && error.signedOut) throw new Error(`${app.name} didn't accept that key. Nothing was saved.`);
        throw error;
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    }

    // ---- the screens -------------------------------------------------------

    const page = servePage(bb, {
      apps,
      approvals,
      converter,
      savedTools: (app) => savedTools(app)?.tools ?? null,
      refreshTools,
      hasAction: async (app, name) => (await judge.find(app, await toolsOf(app), name, callIn(app))) !== null,
      problemWith: (app) => problems.get(app.id) ?? null,
      forget(id) {
        apps.remove(id);
        problems.delete(id);
        keyNeeded.delete(id);
      },
      needsKey: (app) => keyNeeded.has(app.id),
      exampleFor,
      useKey,
      signInUrl: (target) => signInLink(bbAddress(), target, undefined),
      knowsAddress: () => Boolean(knownAddress),
      rememberAddress: async (address) => {
        await settings.experimental_set({ bbAddress: address });
        knownAddress = address;
      },
      onChange: showChanges,
    });
    bb.rpc.register(rpcContract, {
      overview: () => page.overview(),
      waiting: () => approvals.openRequests().filter(({ state }) => state === "waiting").length,
      health: () => health.all(),
      chat: ({ threadId }) => health.ofChat(threadId).catch(() => null),
      tokenUse: ({ days }) => tokenUse.ofAll(days),
      chatTokenUse: ({ threadId }) => tokenUse.ofChat(threadId),
      outside: async () => ({ machines: await converter.outside() }),
      savedKeys: async () => ({ keys: await envCatalog.names() }),
      tools: ({ app }) => ({ tools: page.tools(app) }),
      tool: ({ app, tool }) => page.tool(app, tool),
      // Only reads what is saved, so opening a chat never waits for an app.
      apps: ({ threadId }) => ({
        apps: apps.list().filter((app) => apps.isTheirs(app)).map((app) => ({
          id: app.id,
          name: app.name,
          host: new URL(app.url).host,
          tools: savedTools(app)?.tools.length ?? null,
          needsKey: keyNeeded.has(app.id),
          on: apps.isOn(app.id, threadId),
          signInUrl: signInLink(bbAddress(), { app: app.id }, threadId),
        })),
      }),
    });
    for (const method of ["tokenUse", "chatTokenUse"] as const) {
      bb.rpc.experimental_whileWatched(method, (read, watching) => {
        const { days = null, threadId = null } = "input" in read ? (read.input as { days?: number; threadId?: string }) : {};
        return tokenUse.watch(days, threadId, watching);
      });
    }
    bb.events.on("thread.deleted", ({ thread }) => {
      apps.forgetThread(thread.id);
      tokenUse.forgetThread(thread.id);
    });

    // A new project starts with every BB connection on, so switch the converted ones off there too.
    const covered = new Set<string>();
    const cover = (projectId: string) => {
      if (covered.has(projectId) || !apps.list().some((app) => app.through)) return;
      covered.add(projectId);
      converter.keepOff().catch((error: unknown) => {
        covered.delete(projectId);
        bb.log.warn(`could not switch converted apps off in a new project: ${messageOf(error)}`);
      });
    };
    bb.events.on("thread.created", ({ thread }) => cover(thread.projectId));

    /** The apps a chat can use right away. */
    const readyIn = (threadId: string) => apps.list().filter((app) => apps.isOn(app.id, threadId) && savedTools(app));
    // A chat without an app here doesn't have to carry the tools for it.
    bb.agents.configure(({ thread }) => ({ tools: readyIn(thread.id).length > 0 ? [FIND, CODE] : [], skills: ["cli-manager"] }));
    // The skill can't name apps the user added, so tell each chat what is here.
    bb.agents.contributeInstructions(({ threadId }) => {
      const ready = readyIn(threadId);
      if (ready.length === 0) return null;
      // The user's own instructions may still call a converted app by its name as an MCP connection.
      const names = ready
        .map(({ id, name, through }) => {
          const notes = [name.toLowerCase() === id ? "" : id, through && through.slug !== id ? `before that the MCP connection ${through.slug}` : ""].filter(Boolean);
          return notes.length > 0 ? `${name} (${notes.join(", ")})` : name;
        })
        .join(", ");
      return `Apps in CLI Manager: ${names}. Your tool list doesn't have their tools. Find them with ${FIND}, then do the job in one script with ${CODE}. In a shell, \`bb cli-manager find <words>\` and \`bb cli-manager code '<javascript>'\` do the same. The cli-manager skill has the rest.`;
    });

    /** The app, unless the user switched it off in the thread that asks. */
    function usable(id: string, threadId: string | undefined): App {
      const app = apps.get(id); // which may go by its name in a script
      if (!apps.isOn(app.id, threadId)) throw new PluginCliError(`The user switched ${app.name} off in this thread, so don't use it here.`);
      return app;
    }

    /** What to do about a name in an error that isn't an app here, or null when the error is about something else. */
    async function adviceOn(error: string, threadId: string | undefined): Promise<string | null> {
      const name = unknownName(error);
      if (!name) return null;
      const all = apps.list();
      return await whereIs(name, {
        here: all.filter(({ id }) => apps.isOn(id, threadId)),
        off: all.filter(({ id }) => !apps.isOn(id, threadId)),
        connections: () => soon(mcp.list().then(({ connections }) => connections), []),
      });
    }
    /** `usable`, with where to look when there is no such app. */
    async function appNamed(id: string, threadId: string | undefined): Promise<App> {
      try {
        return usable(id, threadId);
      } catch (error) {
        const advice = await adviceOn(messageOf(error), threadId).catch(() => null);
        throw advice ? new PluginCliError(messageOf(error), { hint: advice }) : error;
      }
    }

    // ---- tool lists --------------------------------------------------------

    const listFile = (app: App) => join(apps.folder(app.id), "tools.json");
    const savedTools = (app: App) => readJson<{ fetchedAt: number; tools: Tool[] }>(listFile(app));
    const saveTools = (app: App, tools: Tool[]): Tool[] => {
      writePrivate(listFile(app), { fetchedAt: Date.now(), tools });
      judge.forget(app.id); // a new sign-in or key may mean other actions
      problems.delete(app.id);
      keyNeeded.delete(app.id);
      if (app.builtIn) apps.markUsed(app.id);
      showChanges();
      return tools;
    };
    for (const app of apps.list()) if (app.builtIn && savedTools(app)) apps.markUsed(app.id); // from before 0.3.0

    /** A directory app, ready to sign in to. It isn't saved until that worked. */
    function fromDirectory(id: string | null): App | undefined {
      const entry = DIRECTORY.find((app) => app.id === id);
      if (!entry) return undefined;
      const existing = apps.list().find((app) => !app.through && sameAddress(app.url, entry.url));
      return existing ?? newApp(converter.addressFor(entry.name, entry.url, entry.id));
    }
    serveSignIn(bb, {
      signal,
      find: (target) => (target.new ? fromDirectory(target.new) : apps.list().find((app) => app.id === target.app)),
      exampleFor,
      connect,
      onTools(app, tools) {
        if (!apps.list().some(({ id }) => id === app.id)) {
          const problem = apps.problemWith(app);
          if (problem) throw new Error(problem);
          apps.add({ id: app.id, name: app.name, url: app.url });
        }
        saveTools(app, tools);
      },
      onNoSignIn(app) {
        keyNeeded.add(app.id);
        problems.delete(app.id); // the page says what to do, not how the sign-in failed
        showChanges();
      },
      tell,
    });
    const refreshing = new Map<string, Promise<Tool[]>>();
    function refreshTools(app: App): Promise<Tool[]> {
      const running = refreshing.get(app.id);
      if (running) return running;
      const started = connect(app)
        .listTools()
        .then((tools) => saveTools(app, tools))
        .finally(() => refreshing.delete(app.id));
      refreshing.set(app.id, started);
      return started;
    }
    async function toolsOf(app: App): Promise<Tool[]> {
      const saved = savedTools(app);
      return saved && Date.now() - saved.fetchedAt < DAY ? saved.tools : await refreshTools(app);
    }
    async function findTool(app: App, name: string): Promise<Tool> {
      const exact = (tools: Tool[]) => tools.find((tool) => tool.name === name);
      const tool = exact(await toolsOf(app).catch(fail)) ?? exact(await refreshTools(app).catch(fail));
      if (tool) return tool;
      const { matches } = search((savedTools(app)?.tools ?? []).map((entry) => ({ tool: entry, appName: "" })), [name], 3);
      const closest = matches.length > 0 ? `The closest: ${matches.map((match) => match.tool.name).join(", ")}.` : "Search for it first.";
      throw new PluginCliError(`${app.name} has no tool named "${name}". ${closest}`);
    }
    const callIn = (app: App) => (tool: string, args: Record<string, unknown>) => connect(app).call(tool, args, CALL_TIMEOUT);
    /** Runs `job` on every app at once. An app that fails gives its error instead. */
    const onEach = <Result>(chosen: App[], job: (app: App) => Promise<Result>) =>
      Promise.all(
        chosen.map(async (app) => {
          try {
            return { app, result: await job(app) };
          } catch (error) {
            return { app, error: messageOf(error) };
          }
        }),
      );

    /** Up to `limit` tools that match, in the apps this thread may use. */
    async function lookFor(words: string[], app: string | undefined, threadId: string | undefined, limit: number) {
      const chosen = app ? [await appNamed(app, threadId)] : apps.list().filter(({ id }) => apps.isOn(id, threadId));
      const checked = await onEach(chosen, toolsOf);
      const entries = checked.flatMap(({ app, result = [] }) => result.map((tool) => ({ app, tool, appName: `${app.id} ${app.name}` })));
      return { ...search(entries, words, limit), missed: checked.flatMap(({ app, error }) => (error ? [`Not searched: ${app.name}. ${error}`] : [])) };
    }

    /** When nothing here matches: whether BB has a connection by one of these names. */
    async function elsewhere(words: string[], threadId: string | undefined): Promise<string[]> {
      const connections = await soon(mcp.list().then((listed) => listed.connections), []);
      const found = connections.filter(({ slug, name }) => words.some((word) => word.length > 2 && `${slug} ${name}`.toLowerCase().includes(word.toLowerCase())));
      const here = apps.list().filter(({ id }) => apps.isOn(id, threadId)).map(({ name }) => name).join(", ");
      return [
        here ? `Searched: ${here}.` : "No app is connected and switched on in this thread.",
        ...(found.length > 0 ? [`BB's MCP connections with that name, which you use through your MCP tools: ${found.map(({ name }) => name).join(", ")}.`] : []),
      ];
    }

    /** The same app as the user has it now, or undefined when it was removed or replaced. */
    const asItIsNow = (app: App) => apps.list().find(({ id, url, since }) => id === app.id && url === app.url && since === app.since);
    const GONE = ({ name }: App) => `${name} was disconnected or changed while the card was open.`;

    /** For "Always allow" on a card, which names exactly these. */
    const allowAlways = (app: App, names: string[]) => {
      apps.setRules(app.id, names, "always");
      showChanges();
    };

    /**
     * Why an approved call must not be sent any more, or null. A card can stay open
     * for a day, and by then the app may be gone or the tool may do something else.
     * What an app says about its tools counts for an hour.
     */
    async function changedSince(app: App, tool: Tool, args: Record<string, unknown>, shown: Pick<Decision, "basis">, threadId: string): Promise<string | null> {
      const now = asItIsNow(app);
      if (!now) return GONE(app);
      if (!apps.isOn(app.id, threadId)) return `The user switched ${app.name} off in this thread.`;
      try {
        const saved = savedTools(app);
        const tools = saved && Date.now() - saved.fetchedAt < HOUR ? saved.tools : await refreshTools(app);
        const latest = tools.find(({ name }) => name === tool.name);
        // Judged as it was then, but with what the user has set to ask or switched off since.
        const again = latest && (await judge.decide({ ...app, asks: now.asks, blocked: now.blocked }, latest, args, callIn(app)));
        return again?.basis === shown.basis ? null : `${app.name} changed what this does while the card was open. Ask again, so the user sees what it does now.`;
      } catch (error) {
        return `${app.name} couldn't be checked before sending. ${messageOf(error)}`;
      }
    }
    /** A tool, or an action inside one, by the name `allow` and `show` take, and when it asks. */
    async function findAny(app: App, name: string): Promise<{ tool: Tool; rule: string }> {
      const tools = await toolsOf(app).catch(fail);
      const isOwn = tools.some((tool) => tool.name === name);
      const inside = isOwn ? null : await judge.find(app, tools, name, callIn(app)).catch(fail);
      const tool = inside?.tool ?? (await findTool(app, name));
      const rule = inside ? null : ruleOf(tool, app, apart(app));
      if (rule === "off") throw new PluginCliError(switchedOff(name).message);
      if (inside || !isWrapper(tool)) {
        const reason = inside ? inside.reason : whyAsks(tool, app, apart(app));
        return { tool, rule: reason ? `Asks the user first: ${reason}` : "Runs freely" };
      }
      if (rule === "free") return { tool, rule: "Runs freely, whatever the action inside" };
      if (rule === "inside") return { tool, rule: `Goes by the action inside. ${INSIDE_RULES[insideOf(tool, app)]}` };
      return {
        tool,
        rule: canBeFree(tool)
          ? "Asks the user first. Once they allow it, the lookups inside it run freely and anything else still asks"
          : "Asks the user first. They can allow one action inside it at a time",
      };
    }
    /** When a tool asks, in a few words. */
    const ruleLabel = (tool: Tool, app: App) => {
      const rule = ruleOf(tool, app, apart(app));
      return rule === "inside" ? INSIDE_LABELS[insideOf(tool, app)] : RULES[rule];
    };
    /** The tools a script plainly calls that ask whatever their input is. The rest is found out when it runs. */
    const asksIn = (script: string, threadId: string | undefined): string[] =>
      apps
        .list()
        .filter((app) => apps.isOn(app.id, threadId))
        .flatMap((app) => {
          const called = toolsCalled(script, app.id);
          const named = called.size === 0 ? [] : (savedTools(app)?.tools ?? []).filter(({ name }) => called.has(name));
          return named.filter((tool) => ruleOf(tool, app, apart(app)) === "asks").map(({ name }) => name);
        });

    /** What `--data` names: something saved by an earlier command, or a file on the agent's machine. */
    async function dataFrom(source: string, ctx: { cwd?: string; threadId?: string; signal?: AbortSignal }): Promise<ScriptData> {
      const saved = code.read(source) ?? approvals.read(source);
      if (saved && saved.state !== "done") throw new PluginCliError(`${source} has no answer to use. See \`bb cli-manager result ${source}\`.`);
      const { text, isBinary } = saved ? { text: saved.text, isBinary: false } : await readCallerFile(bb, ctx, source);
      if (text.length > MAX_DATA) throw new PluginCliError(`${source} is too large: ${text.length} characters${isBinary ? " when written out as text" : ""}, and at most ${MAX_DATA} fit.`);
      return isBinary ? { kind: "text", text } : asData(text, saved ? "" : source);
    }

    const code = createCode({
      directory: join(directory, "scripts"),
      signal,
      approvals,
      apps: (threadId) => apps.list().filter((app) => apps.isOn(app.id, threadId)),
      usable,
      findTool,
      decide: judge.decide,
      changedSince,
      find: async (words, app, threadId) =>
        (await lookFor([words], app, threadId, 25)).matches.map(({ app, tool }) => {
          const rule = ruleOf(tool, app, apart(app));
          return {
            app: app.id,
            tool: tool.name,
            call: signature(nameInScript(app.id), tool),
            ...(isMarked(tool) ? { changesSomething: true } : {}),
            runsFreely: rule === "inside" ? insideOf(tool, app).replace("lookups", "only lookups") : rule === "free",
            ...(rule === "off" ? { off: true } : {}),
            about: summaryOf(tool),
          };
        }),
      session: (app, stopped) => connect(app).session(stopped),
      allowAlways,
      needsUser,
      targetOf,
      adviceOn,
      tell,
    });

    // ---- what the command and the tools share ------------------------------

    async function findText(words: string[], app: string | undefined, threadId: string | undefined): Promise<string> {
      const { matches, total, unknown, missed } = await lookFor(words, app, threadId, SHOWN);
      const labels = matches.map(({ app, tool }) => ruleLabel(tool, app));
      const isAlike = labels.length > 1 && new Set(labels).size === 1;
      const lines = matches.map(({ app, tool }, index) => {
        const marks = [isAlike ? "" : labels[index], labels[index] === RULES.free && isMarked(tool) ? "changes something" : ""].filter(Boolean);
        const label = marks.length > 0 ? `  [${marks.join(", ")}]` : "";
        const call = signature(nameInScript(app.id), tool);
        // The best few show their input. The others are there to be looked up by name.
        return index < SHOWN_IN_FULL ? `${call}${label}\n  ${summaryOf(tool)}` : `${call.slice(0, call.indexOf("("))}${label}  ${clipLine(summaryOf(tool), 90)}`;
      });
      if (isAlike) lines.unshift(`Each of these: ${labels[0]}.`);
      if (matches.length > 0 && unknown.length > 0) lines.unshift(`No tool says anything about ${unknown.map((word) => `"${word}"`).join(" or ")}. These match the rest:`);
      if (total === 0) lines.push("No tools match. Try other words.", ...(await elsewhere(words, threadId)));
      if (total > matches.length) lines.push(`${total - matches.length} more. Add a word to narrow it.`);
      return [...lines, ...missed].join("\n");
    }

    async function showText(app: App, name: string): Promise<string> {
      const { tool, rule } = await findAny(app, name);
      return [
        `${app.id} ${tool.name}`,
        isMarked(tool) && rule.startsWith("Runs freely") ? `${rule}. It changes something, so only use it when the user's own request calls for it` : rule,
        tool.description,
        `In a script: ${signature(nameInScript(app.id), tool)}`,
        `Input: ${JSON.stringify(tool.inputSchema ?? {}, null, 2)}`,
      ].join("\n\n");
    }

    /** Checks a script and what it works on, then runs it. */
    async function runCode(
      given: { script: string; data?: string; why?: string },
      ctx: { cwd?: string; threadId?: string; signal?: AbortSignal },
      options: { wait: number; isTool?: boolean },
    ) {
      const { script, why } = given;
      if (!script.trim()) throw new PluginCliError("The script is empty.");
      if (script.length > MAX_SCRIPT)
        throw new PluginCliError(`That script is longer than ${MAX_SCRIPT} characters. Put what it works on in a file and add \`--data <path>\` (\`data\` in the tool). The script gets it as \`data\`.`);
      const data = given.data === undefined ? undefined : await dataFrom(given.data, ctx);
      // Said before anything runs, so the lookups don't have to run twice.
      const asking = why?.trim() ? [] : asksIn(script, ctx.threadId);
      if (asking.length > 0) needsUser(ctx.threadId, undefined, asking.join(", "));
      return await code.runScript(script, ctx, { ...options, why, data });
    }

    registerTools(bb, {
      async find(words, app, threadId) {
        const name = words.trim();
        if (!name) throw new PluginCliError("Say what to look for.");
        const chosen = app ? [await appNamed(app, threadId)] : apps.list().filter(({ id }) => apps.isOn(id, threadId));
        const exact = chosen.filter((app) => savedTools(app)?.tools.some((tool) => tool.name === name));
        if (exact.length === 0) return await findText(name.split(/\s+/), app, threadId);
        const shown = await onEach(exact, (app) => showText(app, name));
        const text = shown.map(({ result, error }) => result ?? error).join("\n\n");
        if (shown.some(({ result }) => result)) return text;
        throw new PluginCliError(text);
      },
      code: runCode,
    });

    // Runs once BB is ready for it.
    bb.background.service("script-messages", {
      async start(stopped) {
        await code.tellOwed();
        if (!stopped.aborted) await new Promise((resolve) => stopped.addEventListener("abort", resolve, { once: true }));
      },
    });

    // ---- changes to the manager itself: the user decides these too ---------

    async function askAboutManager(
      ctx: { threadId?: string; signal?: AbortSignal },
      options: { why?: string; wait: number },
      change: { tool: string; args: Record<string, unknown> } & Pick<CardText, "heading" | "reason" | "target" | "action" | "input" | "description">,
      apply: () => string | Promise<string>,
    ) {
      const { tool, args, ...card } = change;
      const { threadId, why } = needsUser(ctx.threadId, options.why, `\`${tool}\``);
      const entry = approvals.ask({ threadId, appId: MANAGER_ID, tool, args }, MANAGER, { ...card, why, always: "" }, async () => {
        try {
          return { status: "ok", text: await apply() };
        } catch (error) {
          return { status: "error", text: messageOf(error) };
        }
      });
      return await approvals.waitFor(entry, options.wait, ctx.signal, false);
    }

    // ---- the command -------------------------------------------------------

    const full = { type: "boolean", description: "Print everything, however long" } as const;
    const why = { type: "string", description: "One plain sentence for the user: what this does and why. Needed when it asks" } as const;
    const wait = {
      type: "integer",
      min: 0,
      max: 600,
      default: 90,
      description: "Seconds to wait for the user before returning; the card stays open for a day",
    } as const;
    const appName = { name: "app", description: "The app's short name, from `list`", required: true } as const;
    const toolName = { name: "tool", description: "Exact tool name", required: true } as const;
    const toolNames = { name: "tools", description: "Exact tool names", required: true, variadic: true } as const;

    bb.cli.register(
      defineCli({
        name: "cli-manager",
        summary: "Use your connected apps from one short script. The user decides for each app what asks them first.",
        commands: {
          list: cliCommand({
            summary: "List the connected apps, whether each is signed in, and what is waiting for the user",
            options: { check: { type: "boolean", description: "Connect to every app now, instead of saying how it was in the last day" } },
            async run({ options }, ctx) {
              const checked = await onEach(apps.list(), (app) => {
                const isStale = options.check || problems.has(app.id);
                return (isStale ? refreshTools : toolsOf)(usable(app.id, ctx.threadId));
              });
              const lines = checked.map(({ app, result, error }) => {
                const isApart = apart(app);
                const count = (rule: Rule, text: string) => {
                  const found = result?.filter((tool) => ruleOf(tool, app, isApart) === rule).length ?? 0;
                  return found > 0 ? [`${found} ${text}`] : [];
                };
                const counts = [...count("free", "run freely"), ...count("inside", "go by the action inside"), ...count("asks", "ask the user first"), ...count("off", "switched off by the user")];
                const state = result ? `Connected. ${result.length} tools: ${counts.join(", ")}. The user set it to ${ACCESS_SAID[app.access]}.` : error;
                const inScript = nameInScript(app.id) === app.id ? "" : `  (${nameInScript(app.id)} in a script)`;
                return `${app.id}  ${app.name}  ${new URL(app.url).host}${inScript}\n  ${state}`;
              });
              const waiting = approvals.openRequests().map(({ id, appId, tool, state }) => `  ${id}  ${appId} ${tool}  ${state}`);
              return out([...lines, ...(waiting.length > 0 ? ["Open requests:", ...waiting] : [])].join("\n"));
            },
          }),
          find: cliCommand({
            summary: "Find tools by keyword, in every app or one",
            positionals: [{ name: "words", description: "Words to look for", required: true, variadic: true }],
            options: { app: { type: "string", description: "Only look in this app" } },
            async run({ positionals, options }, ctx) {
              return out(await findText(positionals.words, options.app, ctx.threadId));
            },
          }),
          show: cliCommand({
            summary: "Show what a tool does and the input it takes",
            positionals: [appName, toolName],
            async run({ positionals }, ctx) {
              return out(await showText(await appNamed(positionals.app, ctx.threadId), positionals.tool));
            },
          }),
          code: cliCommand({
            summary: "Run a short JavaScript that uses any of the tools. The way to do anything with more than one call",
            positionals: [{ name: "script", description: "The script, in one pair of single quotes. It gives back what it returns" }],
            options: {
              file: { type: "string", placeholder: "path", description: "Read the script from this file instead, so nothing in it needs quoting" },
              data: {
                type: "string",
                placeholder: "path or id",
                description: "Hand the script a file, or the saved answer of an earlier command, as `data`. JSON arrives parsed, other text as text, a picture as base64",
              },
              why: { ...why, description: "One plain sentence for the user: what this does and why. Needed when it uses a tool that asks" },
              wait: { ...wait, description: "Seconds to wait before returning. The script carries on, and you get a message when it ends" },
              full,
            },
            async run({ positionals, options }, ctx) {
              if ((positionals.script === undefined) === (options.file === undefined))
                throw new PluginCliError("Give the script in single quotes, or its file with --file <path>.", { hint: "One of the two, not both." });
              const script = options.file === undefined ? positionals.script! : (await readCallerFile(bb, ctx, options.file)).text;
              const { run } = await runCode({ script, data: options.data, why: options.why }, ctx, { wait: options.wait });
              return reportScript(run, options.full);
            },
          }),
          run: cliCommand({
            summary: "Run a tool. Asks the user first, unless they let it run freely",
            positionals: [appName, toolName],
            options: {
              args: { type: "string", stdin: true, description: "The tool's input as a JSON object", placeholder: "json" },
              why,
              wait,
              full,
            },
            async run({ positionals, options }, ctx) {
              const given = parseArgs(options.args);
              const app = await appNamed(positionals.app, ctx.threadId);
              const tool = await findTool(app, positionals.tool);
              const args = withDefaults(tool, given);
              const problem = inputProblem(tool, args);
              if (problem) throw new PluginCliError(problem);

              const connection = connect(app);
              const { reason, action, about, basis, toAllow } = await judge
                .decide(app, tool, args, (name, input) => connection.call(name, input, CALL_TIMEOUT, ctx.signal))
                .catch(fail);
              if (!reason) {
                const { status, text } = await connection.call(tool.name, args, CALL_TIMEOUT, ctx.signal);
                const canKeep = status === "ok" && text.length > MAX_OUTPUT && text.length <= MAX_SAVED && !options.full;
                const shown = canKeep ? brief(text, code.keep(ctx.threadId, text), false) : clip(text, options.full, undefined, "ask for less, such as one page at a time");
                return status === "ok" ? out(shown) : { exitCode: 1, stderr: `${shown}\n` };
              }
              const asked = needsUser(ctx.threadId, options.why, action);
              if (Buffer.byteLength(JSON.stringify(args)) > MAX_INPUT)
                throw new PluginCliError("That input is too large to show the user in full, so it can't be approved. Split it up.");
              const entry = approvals.ask(
                { threadId: asked.threadId, appId: app.id, tool: action, args },
                app.name,
                {
                  heading: `Run this in ${app.name}?`,
                  reason,
                  why: asked.why,
                  target: targetOf(app),
                  action,
                  input: JSON.stringify(args, null, 2),
                  description: clip(about, false, 2_000),
                  always: toAllow.map(plainName).join(", "),
                },
                async (always) => {
                  const problem = await changedSince(app, tool, args, { basis }, asked.threadId);
                  if (problem) return { status: "unsent", text: problem };
                  if (always) allowAlways(app, toAllow);
                  return await connection.call(tool.name, args, CALL_TIMEOUT);
                },
              );
              return await approvals.waitFor(entry, options.wait, ctx.signal, options.full);
            },
          }),
          result: cliCommand({
            summary: "Read how a script ended, or the outcome of a request the user was asked about",
            positionals: [{ name: "id", description: "Script or request id", required: true }],
            options: { full },
            async run({ positionals, options }) {
              const script = code.read(positionals.id);
              if (script) return reportScript(script, options.full);
              const request = approvals.read(positionals.id);
              if (!request) throw new PluginCliError(`No request "${positionals.id}".`);
              return report(request, options.full);
            },
          }),
          "sign-in": cliCommand({
            summary: "Get a sign-in link for the user. Also connects a well-known app, such as linear or notion",
            positionals: [appName],
            async run({ positionals }, ctx) {
              const isConnected = apps.list().some(({ id }) => id === positionals.app);
              const app = isConnected ? apps.get(positionals.app) : fromDirectory(positionals.app);
              if (!app) throw new PluginCliError(`There is no app "${positionals.app}".`, { hint: directoryHint(positionals.app) });
              const target = isConnected ? { app: app.id } : { new: positionals.app };
              const link = signInLink(bbAddress(), target, ctx.threadId);
              const works = isConnected && (await refreshTools(app).then(() => true, () => false));
              return out(
                works
                  ? `${app.name} already works. No sign-in is needed. If a call says otherwise, give the user this link:\n${link}`
                  : `Give the user this link. It doesn't expire:\n${link}\n\nEnd your turn. You will get a message in this thread once they are signed in.`,
              );
            },
          }),
          add: cliCommand({
            summary: "Connect a new app that has an MCP address. Asks the user",
            positionals: [
              { name: "app", description: "A short name, such as paid-media", required: true },
              { name: "url", description: "The app's https MCP address", required: true },
            ],
            options: { name: { type: "string", description: "The name the user sees. Defaults to the short name" }, why, wait },
            async run({ positionals, options }, ctx) {
              const added = { id: positionals.app, name: (options.name ?? positionals.app).trim(), url: positionals.url };
              const stopIfWrong = () => {
                const problem = apps.problemWith(added);
                if (problem) throw new PluginCliError(problem);
              };
              stopIfWrong();
              return await askAboutManager(
                ctx,
                options,
                {
                  tool: "add",
                  args: added,
                  heading: `Connect ${added.name}?`,
                  reason: "Lets agents use a new app. Every tool in it will ask you first",
                  target: MANAGER,
                  action: `${added.name} (${added.id})`,
                  input: added.url,
                  description: "Saves the address. If the app needs a sign-in, you get a link next.",
                },
                () => {
                  stopIfWrong(); // another request may have added it while the card was open
                  apps.add(added);
                  showChanges();
                  return `${added.name} is connected. Next, run \`bb cli-manager sign-in ${added.id}\`. If ${added.name} gave the user a key instead, they paste it at ${bbAddress()}${PAGE_PATH}. Never ask for it in the chat.`;
                },
              );
            },
          }),
          check: cliCommand({
            summary: "Say which MCP connections take up chat space, and which chats keep running out of room",
            async run() {
              const { connections } = await mcp.list();
              await Promise.all(connections.map((connection) => mcp.measure(connection)));
              const { mcp: found } = await converter.connections();
              const { chats, chatsChecked, days } = await health.all();
              const sizes = found.map(({ name, size, advice, why }) => {
                const cost = size ? `${size.tools} tools, about ${size.tokens.toLocaleString("en-US")} tokens` : "size unknown";
                return `  ${name}  [${advice === "convert" ? "convert" : "leave"}]  ${cost}\n    ${why}`;
              });
              return out(
                [
                  "BB's MCP connections:",
                  ...(sizes.length > 0 ? sizes : ["  None outside CLI Manager."]),
                  "",
                  `Chats that compacted 3 or more times within 15 minutes, of ${chatsChecked} used in the last ${days} days:`,
                  ...(chats.length > 0 ? chats.map(describeChat) : ["  None."]),
                ].join("\n"),
              );
            },
          }),
          convert: cliCommand({
            summary: "Move one of BB's MCP connections here, so chats stop loading its tools. Asks the user",
            positionals: [{ name: "connection", description: "Its short name, from `bb mcp-gateway list`", required: true }],
            options: { why, wait },
            async run({ positionals, options }, ctx) {
              const found = (await mcp.list()).connections.find(({ slug, id }) => slug === positionals.connection || id === positionals.connection);
              if (!found) throw new PluginCliError(`BB has no MCP connection "${positionals.connection}".`, { hint: "See `bb mcp-gateway list`." });
              return await askAboutManager(
                ctx,
                options,
                {
                  tool: "convert",
                  args: { connection: found.id },
                  heading: `Move ${found.name} to CLI Manager?`,
                  reason: "Changes which chats can use it",
                  target: MANAGER,
                  action: `${found.name} (${found.slug})`,
                  input: found.url,
                  description:
                    "Chats stop loading its tools. Agents use it through `bb cli-manager` instead, and every tool asks you first until you let it run freely or give the app full access. It keeps using the login BB has. You can move it back on the CLI Manager page.",
                },
                async () => {
                  const app = apps.get(await converter.convert(found.id));
                  showChanges();
                  return savedTools(app)
                    ? `${found.name} is in CLI Manager as ${app.id}. Find its tools with \`bb cli-manager find <words> --app ${app.id}\`.`
                    : `${found.name} is in CLI Manager as ${app.id}. Next, run \`bb cli-manager sign-in ${app.id}\`.`;
                },
              );
            },
          }),
          remove: cliCommand({
            summary: "Forget an app and its sign-in. A converted app goes back to BB's MCP connections. Asks the user",
            positionals: [appName],
            options: { why, wait },
            async run({ positionals, options }, ctx) {
              const app = apps.get(positionals.app);
              return await askAboutManager(
                ctx,
                options,
                {
                  tool: "remove",
                  args: { app: app.id },
                  heading: `Disconnect ${app.name}?`,
                  reason: app.through
                    ? "Chats go back to loading its tools, and nothing asks you first there"
                    : "Agents lose access to this app until you sign in again",
                  target: MANAGER,
                  action: `${app.name} (${app.id})`,
                  input: app.url,
                  description: app.through
                    ? "Puts it back in BB's MCP connections as it was, and deletes your choices for its tools."
                    : "Deletes the saved sign-in and your choices for its tools.",
                },
                async () => {
                  await converter.remove(app);
                  showChanges();
                  return app.through
                    ? `${app.name} is back in BB's MCP connections.`
                    : `${app.name} is disconnected and its saved sign-in is deleted.`;
                },
              );
            },
          }),
          access: cliCommand({
            summary: "Set what asks the user in an app: everything, only risky things, or nothing. Asks the user, unless it makes an app stricter",
            positionals: [
              { name: "level", description: "ask, risky or full", required: true },
              { name: "apps", description: "The apps' short names, from `list`", required: true, variadic: true },
            ],
            options: { why, wait },
            async run({ positionals, options }, ctx) {
              const level = ACCESS.find((known) => known === positionals.level);
              if (!level) throw new PluginCliError(`"${positionals.level}" isn't a level.`, { hint: `Use one of: ${ACCESS.join(", ")}.` });
              const chosen = [...new Set(positionals.apps)].map(apps.get);
              const ids = chosen.map(({ id }) => id);
              const names = chosen.map(({ name }) => name).join(" and ");
              const apply = () => {
                const gone = chosen.find((app) => !asItIsNow(app));
                if (gone) throw new Error(GONE(gone));
                apps.setAccess(ids, level);
                showChanges();
                return `${names}: ${ACCESS_SAID[level]}. What the user chose for single tools stays.`;
              };
              const isLooser = (app: App) => ACCESS.indexOf(level) > ACCESS.indexOf(app.access);
              if (!chosen.some(isLooser)) return out(apply());
              return await askAboutManager(
                ctx,
                options,
                {
                  tool: "access",
                  args: { level, apps: ids },
                  heading: level === "full" ? `Give agents full access to ${names}?` : `Only ask you about risky things in ${names}?`,
                  reason:
                    level === "full"
                      ? "From now on, any agent can send, spend and delete there without your OK"
                      : "From now on, any agent can look things up, save drafts and make ordinary edits there without your OK",
                  target: MANAGER,
                  action: ACCESS_SAID[level],
                  input: chosen.map((app) => `${targetOf(app)}\n  now: ${ACCESS_SAID[app.access]}`).join("\n"),
                  description:
                    (level === "full"
                      ? "This works like a normal MCP connection: nothing asks you first."
                      : "Sending, publishing, deleting, spending, ads, sharing access, passwords and code still ask you.") +
                    " Tools you set to ask, or switched off, stay that way. You can change this any time on the CLI Manager page.",
                },
                apply,
              );
            },
          }),
          allow: cliCommand({
            summary: "Let lookups run without asking, once the user agrees",
            positionals: [appName, toolNames],
            options: { why, wait },
            async run({ positionals, options }, ctx) {
              const app = apps.get(positionals.app);
              const tools: Tool[] = [];
              for (const name of new Set(positionals.tools)) tools.push((await findAny(app, name)).tool);
              const named = tools.filter((tool) => isWrapper(tool) && !canBeFree(tool));
              if (named.length > 0)
                throw new PluginCliError(`Any action can run inside ${named.map(({ name }) => name).join(", ")}, so it can't be allowed as a whole.`, {
                  hint: `Allow one action at a time, by the name its card shows, such as ${named[0]!.name}:<action>.`,
                });
              const marked = tools.filter((tool) => !canBeFree(tool)).map((tool) => tool.name);
              if (marked.length > 0)
                throw new PluginCliError(`${app.name} marks these as changing something, so they can't be allowed from here: ${marked.join(", ")}`, {
                  hint: "They ask the user when you run them, and the card has an Always allow button.",
                });
              const names = tools.map((tool) => tool.name);
              return await askAboutManager(
                ctx,
                options,
                {
                  tool: "allow",
                  args: { app: app.id, tools: names },
                  heading: `Stop asking you about ${names.length === 1 ? "this tool" : `these ${names.length} tools`}?`,
                  reason: "From now on, any agent can run them without your OK",
                  target: targetOf(app),
                  action: "Run without asking",
                  input: tools
                    .map((tool) => `${plainName(tool.name)}\n  ${isWrapper(tool) ? "Only the lookups inside it. Anything else it runs still asks you." : firstSentence(tool.description)}`)
                    .join("\n"),
                  description: "Only agree to tools that look things up. You can undo it later.",
                },
                () => {
                  const now = asItIsNow(app);
                  if (!now) throw new Error(GONE(app));
                  const off = names.find((name) => now.blocked.has(name));
                  if (off) throw switchedOff(off); // while the card was open
                  apps.setRules(app.id, names, "free");
                  showChanges();
                  return `These now run freely in ${app.name}: ${names.join(", ")}`;
                },
              );
            },
          }),
          "ask-first": cliCommand({
            summary: "Make tools ask the user again. Takes effect at once",
            positionals: [appName, toolNames],
            async run({ positionals }) {
              const app = apps.get(positionals.app);
              const known = savedTools(app)?.tools ?? [];
              const names = positionals.tools.filter((name) => !app.blocked.has(name)); // off is stricter still
              const ended = names.flatMap((name) => rulesInside(known, name, apps.ruleNames(app.id)));
              apps.setRules(app.id, names, "asks", ended);
              showChanges();
              const off = positionals.tools.filter((name) => app.blocked.has(name));
              return out(
                [
                  ...(names.length > 0 ? [`These now ask the user first in ${app.name}: ${names.join(", ")}`] : []),
                  ...(off.length > 0 ? [`The user switched these off, and they stay off: ${off.join(", ")}`] : []),
                ].join("\n"),
              );
            },
          }),
          "test-card": cliCommand({
            summary: "Show the approval card without running anything",
            options: { wait },
            async run({ options }, ctx) {
              return await askAboutManager(
                ctx,
                { ...options, why: "Checks that the card reaches you and that your answer gets back." },
                {
                  tool: "test-card",
                  args: {},
                  heading: "Does this card work?",
                  reason: "This is only a test",
                  target: MANAGER,
                  action: "test-card",
                  input: "{}",
                  description: "Runs nothing in any app, whichever button you press.",
                },
                () => "The card works. Nothing was run in any app.",
              );
            },
          }),
        },
      }),
    );
  };
}

const clipLine = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text);

/** The first sentence that says something: some tools open with just "Read-only.", which `find` says in its own way. */
function summaryOf(tool: Tool): string {
  const description = tool.description.replace(WANTS_ASKING, "").trim().replace(/^read-only[.:]\s+/i, "");
  const first = firstSentence(description);
  const rest = description.replace(/\s+/g, " ").slice(first.length).trim();
  return first.length < 20 && rest ? `${first} ${firstSentence(rest)}` : first;
}

const RULES = { free: "runs freely", asks: "asks the user", off: "switched off by the user" };
const INSIDE_LABELS = { lookups: "lookups inside run freely", "all but risky": "risky actions inside ask the user", "all but set apart": "runs freely, except what the user set apart" };
const INSIDE_RULES = {
  lookups: "Lookups run freely, and anything else asks the user first",
  "all but risky": "Risky ones ask the user first, and the rest run freely",
  "all but set apart": "They run freely, except the ones the user set to ask or switched off",
};
const ACCESS_SAID: Record<Access, string> = { ask: "ask about everything", risky: "ask only about risky things", full: "full access" };

/** What a promise gives, or `otherwise` when it takes too long or fails. */
const soon = <Value>(promise: Promise<Value>, otherwise: Value): Promise<Value> =>
  Promise.race([promise.catch(() => otherwise), new Promise<Value>((resolve) => setTimeout(resolve, ADVICE_TIME, otherwise).unref())]);

const out = (text: string) => ({ exitCode: 0, stdout: `${text}\n` });

function directoryHint(wanted: string): string {
  const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const refused = APPROVED_ONLY.find((name) => plain(name) === plain(wanted));
  return refused
    ? `${refused} only lets in apps it has approved, so CLI Manager can't sign in to it.`
    : `Ready to connect by name: ${DIRECTORY.map(({ id }) => id).join(", ")}. For another app, use \`bb cli-manager add\`.`;
}

const CAUSES: Record<ChatHealth["cause"], string> = {
  mcp: "Loaded MCP tools take much of the space",
  setup: "The system prompt, skills and memory files take most of the space",
  conversation: "The conversation itself fills the space, not MCP tools",
  unknown: "The cause is unclear",
};
const describeChat = ({ threadId, title, burst, cause }: ChatHealth) =>
  `  ${threadId}  ${title}\n    ${burst} times in 15 minutes. ${CAUSES[cause]}.`;

const targetOf = (app: App) => `${app.name} · ${new URL(app.url).host}`;

function fail(error: unknown): never {
  throw new PluginCliError(messageOf(error));
}

/** Stops before a card that nobody would see, or that wouldn't say what it is for. */
function needsUser(threadId: string | undefined, why: string | undefined, what: string): { threadId: string; why: string } {
  if (!threadId) throw new PluginCliError(`${what} needs the user's OK, so it only runs from a BB thread, where they can see the card.`);
  if (!why?.trim())
    throw new PluginCliError(`${what} asks the user first. Add --why "<one plain sentence>" (\`why\` in the tool), so they know what they are approving.`);
  return { threadId, why: clip(why.trim(), false, 1_000) };
}

function parseArgs(text: string | undefined): Record<string, unknown> {
  if (!text?.trim()) return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new PluginCliError(`--args is not valid JSON: ${messageOf(error)}`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new PluginCliError("--args must be a JSON object.");
  return value as Record<string, unknown>;
}
