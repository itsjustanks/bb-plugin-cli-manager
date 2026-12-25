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
    return { connections };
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
  expect((await world.overview()).apps).toHaveLength(1);
});

test("an address becomes a command, and an app without a login is ready at once", async () => {
  const world = await setup();
  expect(await (await world.change(PAID)).json()).toEqual({ id: "paid-media" });
  await vi.waitFor(async () => expect((await world.overview()).apps[1]).toMatchObject({ id: "paid-media", tools: { total: 8, free: 0 } }), {
    timeout: 10_000,
  });
  expect((await world.cli("find", "balance", "--app", "paid-media")).stdout).toContain("paid-media get_balance");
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

test("MCP connections are offered, the ones that can be added first, with the reason when one can't", async () => {
  const world = await setup([
    connection("Mailer", "https://mailer.test/mcp", { headerNames: ["x-key"] }),
    connection("Helpdesk", "https://help.test/mcp", { enabled: false }),
    connection("Bank", "https://bank.test/mcp", { homeProjectId: "proj_1" }),
    connection("Search Atlas", "https://mcp.searchatlas.com/mcp/", { enabled: false }),
  ]);
  const { mcp, apps } = await world.overview();
  expect(mcp).toEqual([
    { name: "Helpdesk", url: "https://help.test/mcp", host: "help.test", problem: null },
    expect.objectContaining({ name: "Mailer", problem: expect.stringContaining("uses a key") }),
    expect.objectContaining({ name: "Bank", problem: expect.stringContaining("one project") }),
  ]);
  expect(apps[0]!.alsoInMcp).toBe(false); // it is there, but switched off
});

test.each([[{ enabled: true }], [{ enabled: false, projects: [{ enabled: true }] }]])(
  "an app that is also on in MCP connections is flagged (%o)",
  async (extra) => {
    const world = await setup([connection("Search Atlas", "https://mcp.searchatlas.com/mcp/", extra)]);
    expect((await world.overview()).apps[0]!.alsoInMcp).toBe(true);
  },
);

test("the page still works when MCP connections can't be read", async () => {
  const world = await setup(new Error("off"));
  expect(await world.overview()).toMatchObject({ mcp: [], apps: [{ id: "searchatlas", tools: null, loadTokens: null }] });
});

test("the user decides which tools run freely, except ones the app marks", async () => {
  const world = await setup();
  await world.change({ do: "refresh", app: "searchatlas" });
  const rules = async () => Object.fromEntries((await world.tools("searchatlas")).map(({ name, rule }) => [name, rule]));
  expect(await rules()).toMatchObject({ get_balance: "free", se_study_keyword: "asks", ppc_get_keyword_bid: "locked" });

  await world.change({ do: "rule", app: "searchatlas", tool: "se_study_keyword", free: true });
  await world.change({ do: "rule", app: "searchatlas", tool: "get_balance", free: false });
  expect(await rules()).toMatchObject({ get_balance: "asks", se_study_keyword: "free" });
  expect(await world.cli("run", "searchatlas", "se_study_keyword")).toMatchObject({ exitCode: 0 });

  expect((await world.change({ do: "rule", app: "searchatlas", tool: "se_get_links", free: true })).status).toBe(422);
  expect((await world.change({ do: "rule", app: "searchatlas", tool: "nope", free: true })).status).toBe(422);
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
  await vi.waitFor(async () => expect((await world.overview()).apps[1]!.problem).toBeTruthy(), { timeout: 10_000 });
});

test("removing an app on the page forgets it", async () => {
  const world = await setup();
  await world.change(PAID);
  expect((await world.change({ do: "remove", app: "paid-media" })).status).toBe(200);
  expect((await world.overview()).apps).toHaveLength(1);
});

test("a new install learns the user's address once", async () => {
  const world = await setup([], null);
  expect((await world.overview()).knowsAddress).toBe(false);
  await world.change({ do: "remember-address" });
  const at = async () => (await world.overview()).apps[0]!.signInUrl;
  expect(await at()).toMatch(/^https:\/\/bb\.test\//);
  await world.change({ do: "remember-address" }, { ...BROWSER, origin: "https://elsewhere.test" });
  expect(await at()).toMatch(/^https:\/\/bb\.test\//);
  expect((await world.overview()).knowsAddress).toBe(true);
});
