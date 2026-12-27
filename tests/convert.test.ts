import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, expect, test, vi } from "vitest";
import { isOnSomewhere } from "../lib/bb-mcp";
import type { MachineSettings, Overview } from "../lib/contract";
import { createPlugin } from "../lib/plugin";

const STUB = fileURLToPath(new URL("./stub-mcp.mjs", import.meta.url));
const BROWSER = { "content-type": "application/json", origin: "https://bb.test", "sec-fetch-mode": "cors" };
const closers: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

interface Fake {
  id: string;
  slug: string;
  name: string;
  url: string;
  enabled: boolean;
  homeProjectId: string | null;
  headerNames: string[];
  projects: Array<{ projectId: string; enabled: boolean }>;
}
const fake = (slug: string, extra: Partial<Fake> = {}): Fake => ({
  id: `mcpc_${slug}`,
  slug,
  name: slug,
  url: `https://${slug}.test/mcp`,
  enabled: true,
  homeProjectId: null,
  headerNames: [],
  projects: [],
  ...extra,
});
const tool = (name: string, size = 10) => ({ name, description: "x".repeat(size), inputSchema: {} });

/** BB's MCP connections, kept in memory. `log` has every change, in order. */
async function setup(connections: Fake[], options: { broken?: boolean; noPass?: boolean; tools?: Record<string, object> } = {}) {
  const projects = [{ id: "proj_1" }, { id: "proj_2" }];
  const log: string[] = [];
  const find = (reference: string) => connections.find(({ id, slug }) => reference === id || reference === slug)!;
  const rpc: Record<string, (input: any) => unknown> = {
    "connections.list": () => structuredClone({ connections, projects }),
    "tools.list": ({ connection }) => options.tools?.[connection] ?? { tools: [tool("small")], failed: [] },
    "access.setProject": ({ connection, projectId, override }) => {
      const target = find(connection);
      log.push(`${target.slug} ${projectId} ${override}`);
      target.projects = target.projects.filter((entry) => entry.projectId !== projectId);
      if (override) target.projects.push({ projectId, enabled: override === "on" });
      return {};
    },
    "connections.update": ({ connection, update }) => {
      log.push(`${find(connection).slug} ${update.enabled ? "enabled" : "disabled"}`);
      Object.assign(find(connection), update);
      return {};
    },
    "imports.machines": () => ({
      machines: [
        { id: "host_1", name: "Laptop", status: "connected" },
        { id: "host_2", name: "Away", status: "disconnected" },
      ],
    }),
    "imports.scan": () => ({
      found: [
        ["claude-user", "Claude Code", "linear", "https://linear.test/mcp", []],
        ["codex-config", "Codex", "it's mine", "https://keyed.test/mcp", ["Authorization"]],
        ["gemini", "Gemini CLI", "maps", "https://maps.test/mcp", []],
        ["claude-user", "Claude Code", "local", null, []],
        ["codex-config", "Codex", "here", "http://127.0.0.1:9/mcp", []],
      ].map(([source, agent, name, url, needsValues], index) => ({
        key: `key_${index}`,
        path: "/settings",
        transport: url ? "http" : "stdio",
        ...{ source, agent, name, url, needsValues },
      })),
    }),
  };
  const stubLog = join(mkdtempSync(join(tmpdir(), "cli-manager-")), "log");
  const server = { command: process.execPath, args: [STUB], env: { STUB_LOG: stubLog } };
  const passes: string[] = [];
  const plugin = createPlugin([], () => server, {
    askForPass: async () => {
      if (options.noPass) throw new Error("BB didn't give CLI Manager a pass to its MCP connections.");
      passes.push("asked");
      return "the-pass";
    },
    bbServer: () => ({ ...server, args: [options.broken ? "/nowhere.mjs" : STUB] }),
  });
  const { bb, harness } = createFakePluginHost({
    pluginId: "cli-manager",
    appUrl: "https://bb.test",
    sdk: {
      threads: { send: async () => ({}) as never, list: async () => [] as never },
      plugins: { callRpc: (async ({ method, input }: { method: string; input: unknown }) => rpc[method]!(input)) as never },
    },
  });
  closers.push(() => harness.lifecycle.dispose());
  await plugin(bb);
  const directory = bb.storage.experimental_directory();
  const overview = () => harness.behavior.callRpc("overview", null) as Promise<Overview>;
  return {
    connections,
    projects,
    log,
    passes,
    harness,
    overview,
    /** Everything the plugin saved. */
    saved: () =>
      readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"))
        .join("\n"),
    /** Once every size is known. */
    async settled() {
      await vi.waitFor(async () => expect((await overview()).mcp.every(({ advice }) => advice !== "checking")).toBe(true));
      return await overview();
    },
    outside: async () => ((await harness.behavior.callRpc("outside", null)) as { machines: MachineSettings[] }).machines,
    cli: (...argv: string[]) => harness.behavior.runCli(argv, { threadId: "thr_1" } as never),
    async change(body: object) {
      const response = (await harness.behavior.fetchHttp("POST", "/change", { headers: BROWSER, body: JSON.stringify(body) } as never)) as Response;
      return { status: response.status, ...((await response.json()) as { id?: string; error?: string }) };
    },
  };
}

test("only a big connection that chats can load is worth converting", async () => {
  const big = { tools: Array.from({ length: 100 }, (_, index) => tool(`tool_${index}`, 1_000)), failed: [] };
  const world = await setup(
    [
      fake("small", { headerNames: ["x-key"] }),
      fake("big_off", { enabled: false }),
      fake("signed_out"),
      fake("signed_out_key", { headerNames: ["x-key"] }),
      fake("one_project", { homeProjectId: "proj_1" }),
      fake("big"),
    ],
    {
      tools: {
        big,
        big_off: big,
        signed_out: { tools: [], failed: [{ error: "signed_out needs you to sign in: Settings" }] },
        signed_out_key: { tools: [], failed: [{ error: "signed_out_key needs you to sign in: Settings" }] },
      },
    },
  );
  expect((await world.overview()).mcp.some(({ advice }) => advice === "checking")).toBe(true);
  const { mcp } = await world.settled();
  expect(mcp[0]).toMatchObject({ name: "big", advice: "convert", convert: "one-click", size: { tools: 100 } });
  expect(mcp.slice(1).every(({ advice }) => advice === "keep")).toBe(true);
  const how = Object.fromEntries(mcp.map(({ name, convert, on }) => [name, [convert, on]]));
  expect(how).toEqual({
    big: ["one-click", true],
    big_off: ["one-click", false],
    small: ["one-click", true],
    signed_out: ["sign-in", true],
    signed_out_key: [null, true],
    one_project: [null, true],
  });
});

test("converting keeps the login in BB, stops chats loading the tools, and can be undone", async () => {
  const world = await setup([fake("keyed", { headerNames: ["x-key"], enabled: false, projects: [{ projectId: "proj_2", enabled: true }] })]);
  expect(await world.change({ do: "convert", connection: "mcpc_keyed" })).toMatchObject({ status: 200, id: "keyed" });
  // Off in every project before it is switched on, so no chat is offered it on the way.
  expect(world.log).toEqual(["keyed proj_1 off", "keyed proj_2 off", "keyed enabled"]);
  const { apps, mcp } = await world.overview();
  expect(mcp).toEqual([]);
  expect(apps).toMatchObject([{ id: "keyed", login: "bb", alsoInMcp: false, tools: { total: 8, free: 0 } }]);

  expect((await world.cli("run", "keyed", "get_balance", "--why", "Checks.", "--wait", "0")).stdout).toContain("Not run yet");
  expect(world.passes).toHaveLength(1);
  expect(world.saved()).toContain("get_balance");
  expect(world.saved()).not.toContain("the-pass");

  expect((await world.change({ do: "move-back", app: "keyed" })).status).toBe(200);
  expect(world.connections[0]).toMatchObject({ enabled: false, projects: [{ projectId: "proj_2", enabled: true }] });
  expect((await world.overview()).apps).toEqual([]);
});

test("lookups can be allowed in one go, but never ones that may spend credits, touch ads or are marked", async () => {
  const world = await setup([fake("keyed")]);
  await world.change({ do: "convert", connection: "mcpc_keyed" });
  expect((await world.overview()).apps[0]).toMatchObject({ lookupsToAllow: 1, tools: { free: 0 } });
  await world.change({ do: "allow-lookups", app: "keyed" });
  expect((await world.overview()).apps[0]).toMatchObject({ lookupsToAllow: 0, tools: { free: 1 } });
  expect((await world.cli("show", "keyed", "brand_new_tool")).stdout).toContain("Runs freely");
  expect((await world.cli("show", "keyed", "get_balance")).stdout).toContain("Asks the user first");
});

test("agents hear what a converted app was called before", async () => {
  const world = await setup([fake("acme_personal", { name: "Personal", headerNames: ["x-key"] })]);
  await world.change({ do: "convert", connection: "mcpc_acme_personal" });
  const told = world.harness.inspection.registrations.instructionProvider!({ threadId: "thr_1", projectId: "proj_1" });
  expect(told).toContain("before that the MCP connection acme_personal)");
  expect(told).toMatch(/cli_manager_find.*cli_manager_code.*bb cli-manager find/);
});

test("two accounts at one address stay apart", async () => {
  const url = "https://shared.test/mcp";
  const world = await setup([fake("work", { url, headerNames: ["x-key"] }), fake("home", { url, headerNames: ["x-key"] })]);
  await world.change({ do: "convert", connection: "mcpc_work" });
  expect((await world.settled()).mcp).toMatchObject([{ name: "home", on: true }]);
  expect(await world.change({ do: "convert", connection: "mcpc_home" })).toMatchObject({ status: 200, id: "home" });
  expect((await world.change({ do: "convert", connection: "mcpc_home" })).status).toBe(422);
  expect((await world.overview()).apps.map(({ id }) => id)).toEqual(["work", "home"]);
});

test.each([{ broken: true }, { noPass: true }])("a conversion that fails changes nothing (%o)", async (options) => {
  const world = await setup([fake("keyed", { headerNames: ["x-key"], projects: [{ projectId: "proj_1", enabled: false }] })], options);
  const result = await world.change({ do: "convert", connection: "mcpc_keyed" });
  expect(result.status).toBe(422);
  expect(result.error).toContain("nothing was changed");
  expect(world.connections[0]).toMatchObject({ enabled: true, projects: [{ projectId: "proj_1", enabled: false }] });
  expect((await world.overview()).apps).toEqual([]);
});

test("a connection that can't be converted says why and stays as it is", async () => {
  const world = await setup([fake("one_project", { homeProjectId: "proj_1" })]);
  expect(await world.change({ do: "convert", connection: "mcpc_one_project" })).toMatchObject({ status: 422, error: expect.stringContaining("one project") });
  expect(await world.change({ do: "convert", connection: "mcpc_gone" })).toMatchObject({ status: 422 });
  expect(world.log).toEqual([]);
});

test("a project made later doesn't load a converted app, unless the user turns it on there", async () => {
  const world = await setup([fake("keyed")]);
  await world.change({ do: "convert", connection: "mcpc_keyed" });
  world.connections[0]!.projects.find(({ projectId }) => projectId === "proj_1")!.enabled = true;
  world.projects.push({ id: "proj_3" });
  world.log.length = 0;
  await world.harness.behavior.emitThreadEvent("thread.created", { thread: { id: "thr_9", projectId: "proj_3" } as never });
  await vi.waitFor(() => expect(world.log).toEqual(["keyed proj_3 off"]));
  expect((await world.overview()).apps[0]!.alsoInMcp).toBe(true); // proj_1, where the user chose it
});

test("an agent can ask to convert, and the user decides", async () => {
  const world = await setup([fake("keyed")]);
  const asked = await world.cli("convert", "keyed", "--why", "It fills this chat.", "--wait", "0");
  expect(asked.stdout).toContain("Not run yet");
  expect(world.log).toEqual([]);
});

test("check gives an agent the sizes and what to do", async () => {
  const world = await setup([fake("small")]);
  const { stdout } = await world.cli("check");
  expect(stdout).toContain("small  [leave]");
  expect(stdout).toContain("None.");
});

test("connections in the agents' own settings come with the command that removes them", async () => {
  const world = await setup([]);
  await world.change({ do: "add", name: "Maps", url: "https://maps.test/mcp" });
  const machines = await world.outside();
  expect(machines).toHaveLength(1);
  expect(machines[0]!.found.map(({ name, state, remove }) => [name, state, remove])).toEqual([
    ["linear", "ready", "claude mcp remove 'linear' --scope user"],
    ["it's mine", "key", "codex mcp remove 'it'\\''s mine'"],
    ["maps", "added", null],
  ]);
});

test("without any project, a connection counts as on when it is on overall", () => {
  const connection = { homeProjectId: null, projects: [] };
  expect(isOnSomewhere({ ...connection, enabled: true } as never, [])).toBe(true);
  expect(isOnSomewhere({ ...connection, enabled: false } as never, [])).toBe(false);
});
