import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, expect, test, vi } from "vitest";
import { searchAtlas } from "../lib/apps/search-atlas";
import type { Overview, PageTool, ToolDetail } from "../lib/contract";
import { createPlugin } from "../lib/plugin";

const STUB = fileURLToPath(new URL("./stub-mcp.mjs", import.meta.url));
const BROWSER = { "content-type": "application/json", origin: "https://bb.test", "sec-fetch-mode": "cors" };
const closers: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const connection = (name: string, url: string, extra = {}) => ({
  id: name,
  slug: name,
  name,
  url,
  enabled: true,
  homeProjectId: null,
  headerNames: [],
  projects: [],
  ...extra,
});

async function setup(connections: object[] | Error = [], appUrl: string | null = "https://bb.test") {
  const plugin = createPlugin([searchAtlas], (app) => ({
    command: process.execPath,
    args: [app.url.includes("broken") ? "/nowhere.mjs" : STUB],
    env: { STUB_LOG: join(mkdtempSync(join(tmpdir(), "cli-manager-")), "log") },
  }));
  const callRpc = async () => {
    if (connections instanceof Error) throw connections;
    return { connections, projects: [{ id: "proj_1" }] };
  };
  const { bb, harness } = createFakePluginHost({
    pluginId: "cli-manager",
    appUrl,
    sdk: { threads: { send: async () => ({}) as never }, plugins: { callRpc: callRpc as never } },
  });
  closers.push(() => harness.lifecycle.dispose());
  await plugin(bb);
  const rpc = <Result>(method: string, input: unknown) => harness.behavior.callRpc(method, input) as Promise<Result>;
  return {
    cli: (...argv: string[]) => harness.behavior.runCli(argv, { threadId: "thr_1" } as never),
    overview: () => rpc<Overview>("overview", null),
    waiting: () => rpc<number>("waiting", null),
    tools: async (app: string) => (await rpc<{ tools: PageTool[] }>("tools", { app })).tools,
    tool: (app: string, tool: string) => rpc<ToolDetail>("tool", { app, tool }),
    change: (body: object, headers: Record<string, string> = BROWSER, caller?: object) =>
      harness.behavior.fetchHttp("POST", "/change", {
        headers,
        body: JSON.stringify(body),
        ...(caller ? { experimental_caller: caller } : {}),
      } as never) as Promise<Response>,
  };
}

const PAID = { do: "add", name: "Paid Media", url: "https://media.test/mcp" };

test("only the user's own screen can change anything", async () => {
  const world = await setup();
  const { origin: _origin, ...script } = BROWSER;
  for (const headers of [script, { ...BROWSER, "x-bb-cli": "1" }, { ...BROWSER, "x-bb-caller-thread": "thr_1" }])
    expect((await world.change(PAID, headers)).status).toBe(403);
  expect((await world.change(PAID, BROWSER, { kind: "machine", hostId: "host_2" })).status).toBe(403);
  expect((await world.overview()).apps).toEqual([]);
});

test("an address becomes a command, and an app without a login is ready at once", async () => {
  const world = await setup();
  expect(await (await world.change(PAID)).json()).toEqual({ id: "paid-media" });
  await vi.waitFor(async () => expect((await world.overview()).apps[0]).toMatchObject({ id: "paid-media", tools: { total: 8, free: 0 } }), {
    timeout: 10_000,
  });
  expect((await world.cli("find", "balance", "--app", "paid-media")).stdout).toContain("paid_media.get_balance()");
});

test.each([
  [{ ...PAID, url: "http://media.test/mcp" }, "https://"],
  [{ ...PAID, url: "https://media.test/mcp?token=1" }, "password or key"],
  [{ ...PAID, name: "Search Atlas" }, "already uses"],
  [{ ...PAID, name: "<b>" }, "plain name"],
  [{ do: "remove", app: "nope" }, 'no app "nope"'],
])("%o is refused with a reason", async (change, reason) => {
  const world = await setup();
  const response = await world.change(change);
  expect(response.status).toBe(422);
  expect(((await response.json()) as { error: string }).error).toContain(reason);
});

test("a change that makes no sense is refused", async () => {
  const world = await setup();
  expect((await world.change({ do: "everything" })).status).toBe(400);
});

test("names that would share a short name each get their own", async () => {
  const world = await setup();
  await world.change(PAID);
  expect(await (await world.change({ ...PAID, name: "Paid (Media)", url: "https://other.test/mcp" })).json()).toEqual({ id: "paid-media-2" });
});

test.each([
  [{ enabled: true }, true],
  [{ enabled: false, projects: [{ projectId: "proj_1", enabled: true }] }, true],
  [{ enabled: true, projects: [{ projectId: "proj_1", enabled: false }] }, false],
  [{ enabled: false }, false],
])("an app is flagged only when chats also load it from MCP connections (%o)", async (extra, flagged) => {
  const world = await setup([connection("Search Atlas", "https://mcp.searchatlas.com/mcp/", extra)]);
  await world.change({ do: "refresh", app: "searchatlas" });
  const { apps, mcp } = await world.overview();
  expect(apps[0]!.alsoInMcp).toBe(flagged);
  expect(mcp).toEqual([]); // already an app here, so it isn't offered
});

test("the page still works when MCP connections can't be read", async () => {
  const world = await setup(new Error("off"));
  expect(await world.overview()).toMatchObject({ mcp: [], apps: [], hasBbConnections: false });
  expect((await setup().then((other) => other.overview())).hasBbConnections).toBe(true);
});

test("the user decides about every tool: run freely, ask or off", async () => {
  const world = await setup();
  await world.change({ do: "refresh", app: "searchatlas" });
  const rules = async () => Object.fromEntries((await world.tools("searchatlas")).map(({ name, rule }) => [name, rule]));
  const choose = (tool: string, choice: string) => world.change({ do: "rule", app: "searchatlas", tool, choice });
  expect(await rules()).toMatchObject({ get_balance: "free", se_study_keyword: "asks", ppc_get_keyword_bid: "asks" });

  // se_get_links and ppc_get_keyword_bid are marked by the app, and still the user's to decide
  for (const tool of ["se_study_keyword", "se_get_links", "ppc_get_keyword_bid"]) {
    expect((await choose(tool, "free")).status).toBe(200);
    expect(await world.cli("run", "searchatlas", tool)).toMatchObject({ exitCode: 0 });
  }
  await choose("get_balance", "asks");
  await choose("ppc_list_campaigns", "off");
  expect(await rules()).toMatchObject({ get_balance: "asks", se_study_keyword: "free", se_get_links: "free", ppc_list_campaigns: "off" });
  expect((await world.cli("run", "searchatlas", "ppc_list_campaigns")).stderr).toContain("The user switched ppc_list_campaigns off");
  expect((await world.cli("find", "campaigns")).stdout).toContain("[switched off by the user]");
  expect((await world.tool("searchatlas", "ppc_list_campaigns")).reason).toContain("switched this off");

  // an agent can make a tool ask, but not one that is off
  expect((await world.cli("ask-first", "searchatlas", "ppc_list_campaigns", "se_get_links")).stdout).toContain("stay off: ppc_list_campaigns");
  expect(await rules()).toMatchObject({ ppc_list_campaigns: "off", se_get_links: "asks" });

  expect((await choose("nope", "free")).status).toBe(422);
  expect((await choose("get_balance", "inside")).status).toBe(422);
});

test("an app's access changes what asks, and the user's own choices stay", async () => {
  const world = await setup();
  await world.change({ do: "refresh", app: "searchatlas" });
  const choose = (tool: string, choice: string) => world.change({ do: "rule", app: "searchatlas", tool, choice });
  const counts = async () => (await world.overview()).apps[0]!;
  await choose("dpr_send_outreach_email", "asks");
  await choose("se_study_keyword", "off");
  expect(await counts()).toMatchObject({ access: "ask", tools: { total: 8, free: 2, asks: 5, off: 1 }, lookupsToAllow: 0 });
  await world.change({ do: "access", app: "searchatlas", access: "full" });
  expect(await counts()).toMatchObject({ access: "full", tools: { free: 6, asks: 1, off: 1 } });
  expect(await world.cli("run", "searchatlas", "ppc_set_remote_status")).toMatchObject({ exitCode: 0 });
  expect((await world.cli("run", "searchatlas", "dpr_send_outreach_email")).stderr).toContain("--why");
  // picking what the app gives anyway leaves nothing behind
  await choose("dpr_send_outreach_email", "free");
  await world.change({ do: "access", app: "searchatlas", access: "ask" });
  expect(await counts()).toMatchObject({ access: "ask", tools: { free: 2, asks: 5, off: 1 } });

  expect((await world.change({ do: "access", app: "searchatlas", access: "everything" })).status).toBe(400);
  expect((await world.change({ do: "access", app: "searchatlas", access: "full" }, { ...BROWSER, "x-bb-cli": "1" })).status).toBe(403);
});

test("a tool's page shows the command an agent runs", async () => {
  const world = await setup();
  await world.change({ do: "refresh", app: "searchatlas" });
  expect(await world.tool("searchatlas", "get_balance")).toMatchObject({
    reason: null,
    command: "bb cli-manager run searchatlas get_balance --args '{…}'",
  });
  expect((await world.tool("searchatlas", "ppc_set_remote_status")).command).toContain("--why");
});

test("the page says what the user was asked, and what loading every tool would cost", async () => {
  const world = await setup();
  await world.cli("run", "searchatlas", "ppc_set_remote_status", "--why", "Pauses the winter campaign.", "--wait", "0");
  expect(await world.waiting()).toBe(1);
  const { requests, apps, guideTokens } = await world.overview();
  expect(requests).toMatchObject([{ appName: "Search Atlas", tool: "ppc_set_remote_status", why: "Pauses the winter campaign.", state: "waiting" }]);
  expect(apps[0]!.loadTokens).toBeGreaterThan(100);
  expect(guideTokens).toBeGreaterThan(100);
});

test("an app that can't be reached says why, instead of offering a sign-in", async () => {
  const world = await setup();
  await world.change({ ...PAID, name: "Broken", url: "https://broken.test/mcp" });
  await vi.waitFor(async () => expect((await world.overview()).apps[0]!.problem).toBeTruthy(), { timeout: 10_000 });
});

test("removing an app on the page forgets it", async () => {
  const world = await setup();
  await world.change(PAID);
  expect((await world.change({ do: "remove", app: "paid-media" })).status).toBe(200);
  expect((await world.overview()).apps).toEqual([]);
});

test("a new install learns the user's address once", async () => {
  const world = await setup([], null);
  expect((await world.overview()).knowsAddress).toBe(false);
  await world.change({ do: "remember-address" });
  const at = async () => (await world.overview()).directory[0]!.signInUrl;
  expect(await at()).toMatch(/^https:\/\/bb\.test\//);
  await world.change({ do: "remember-address" }, { ...BROWSER, origin: "https://elsewhere.test" });
  expect(await at()).toMatch(/^https:\/\/bb\.test\//);
  expect((await world.overview()).knowsAddress).toBe(true);
});
