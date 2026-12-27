import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, expect, test, vi } from "vitest";
import { searchAtlas } from "../lib/apps/search-atlas";
import { createPlugin } from "../lib/plugin";

const STUB = fileURLToPath(new URL("./stub-mcp.mjs", import.meta.url));
const BROWSER = { "content-type": "application/json", origin: "https://bb.test", "sec-fetch-mode": "cors" };
const hosts: Array<{ dispose: () => Promise<unknown> }> = [];
afterEach(async () => {
  for (const host of hosts.splice(0)) await host.dispose();
});

async function setup() {
  const logs = mkdtempSync(join(tmpdir(), "cli-manager-"));
  // Every app gets its own stand-in, so a test can see which one a call reached.
  const plugin = createPlugin([searchAtlas], (app) => ({
    command: process.execPath,
    args: [STUB],
    env: { STUB_LOG: join(logs, app.id) },
  }));
  const { bb, harness } = createFakePluginHost({
    pluginId: "cli-manager",
    sdk: { threads: { send: async () => ({}) as never } },
    appUrl: "https://bb.test",
  });
  hosts.push({ dispose: () => harness.lifecycle.dispose() });
  await plugin(bb);

  const cards = () => harness.inspection.pendingInteractions;
  return {
    harness,
    plugin,
    directory: bb.storage.experimental_directory(),
    cards,
    /** Every tool call that reached an app. */
    calls: (app = "searchatlas") => {
      try {
        return readFileSync(join(logs, app), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { name: string; arguments: unknown });
      } catch {
        return [];
      }
    },
    messages: () => harness.inspection.sdk.callsTo("threads.send").map((call) => JSON.stringify(call)),
    run: (tool: string, args: object = {}, extra: string[] = [], app = "searchatlas") =>
      harness.behavior.runCli(["run", app, tool, "--args", JSON.stringify(args), ...extra], { threadId: "thr_1" } as never),
    cli: (...argv: string[]) => harness.behavior.runCli(argv, { threadId: "thr_1" } as never),
    card: async () => {
      await vi.waitFor(() => expect(cards()).toHaveLength(1), { timeout: 10_000 });
      return cards()[0]!;
    },
    change: (body: object, headers: Record<string, string> = BROWSER) =>
      harness.behavior.fetchHttp("POST", "/change", { headers, body: JSON.stringify(body) } as never) as Promise<Response>,
    askForCode: (requestId: unknown, headers: Record<string, string> = BROWSER, caller?: object) =>
      harness.behavior.fetchHttp("POST", "/approval-code", {
        headers,
        body: JSON.stringify({ requestId }),
        ...(caller ? { experimental_caller: caller } : {}),
      } as never) as Promise<Response>,
  };
}
type World = Awaited<ReturnType<typeof setup>>;

const WHY = ["--why", "Pauses the winter campaign."];
const requestId = (card: { payload: unknown }) => (card.payload as { requestId: string }).requestId;

async function approve(world: World) {
  const card = await world.card();
  const { code } = (await (await world.askForCode(requestId(card))).json()) as { code: string };
  world.harness.behavior.submitInteraction(card.id, { decision: "approve", code });
}

test("a lookup runs at once, without a card or a thread", async () => {
  const world = await setup();
  const result = await world.harness.behavior.runCli(["run", "searchatlas", "get_balance"]);
  expect(result).toMatchObject({ exitCode: 0 });
  expect(result.stdout).toContain('"ran":"get_balance"');
  expect(world.cards()).toHaveLength(0);
});

test("a failed lookup reports the error", async () => {
  const world = await setup();
  expect(await world.run("get_balance", { fail: true })).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("stub failure") });
});

test.each([
  ["ppc_set_remote_status", "May change ads or ad settings"],
  ["dpr_send_outreach_email", "May contact people"],
  ["se_study_keyword", "Changes something, or its cost isn't clear"],
  ["brand_new_tool", "Changes something, or its cost isn't clear"],
  ["ppc_get_keyword_bid", "May change ads or ad settings"], // reviewed, but now marked as needing confirmation
  ["se_get_links", "Changes something, or its cost isn't clear"], // reviewed, but no longer read-only
])("%s asks, and a no runs nothing", async (tool, reason) => {
  const world = await setup();
  const running = world.run(tool, {}, WHY);
  const card = await world.card();
  expect(card.payload).toMatchObject({ action: tool, reason, why: WHY[1], target: "Search Atlas · mcp.searchatlas.com" });
  world.harness.behavior.cancelInteraction(card.id);
  expect(await running).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("The user said no") });
  expect(world.calls()).toEqual([]);
});

test("an approval runs exactly what the card showed, once", async () => {
  const world = await setup();
  const args = { campaign: 7, status: "PAUSED" };
  const running = world.run("ppc_set_remote_status", args, WHY);
  expect(JSON.parse(((await world.card()).payload as { input: string }).input)).toEqual(args);
  await approve(world);
  expect(await running).toMatchObject({ exitCode: 0, stdout: expect.stringContaining('"campaign":7') });
  expect(world.calls()).toEqual([expect.objectContaining({ name: "ppc_set_remote_status", arguments: args })]);
  expect(world.messages()).toEqual([]); // the command already reported it
});

test.each([
  ["no code", { decision: "approve" }],
  ["a made-up code", { decision: "approve", code: "x".repeat(32) }],
  ["a plain yes", "yes"],
  ["nothing", null],
])("an answer with %s runs nothing", async (_name, answer) => {
  const world = await setup();
  const running = world.run("ppc_set_remote_status", {}, WHY);
  const card = await world.card();
  await world.askForCode(requestId(card)); // a real code exists, but the answer lacks it
  world.harness.behavior.submitInteraction(card.id, answer);
  expect(await running).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("didn't come from the user's card") });
  expect(world.calls()).toEqual([]);
});

test("the code is refused to the bb command, scripts, other machines and closed requests", async () => {
  const world = await setup();
  void world.run("ppc_set_remote_status", {}, WHY);
  const id = requestId(await world.card());
  const { origin, ...script } = BROWSER;
  const { "sec-fetch-mode": _mode, ...onlyOrigin } = BROWSER;
  expect((await world.askForCode(id, script)).status).toBe(403);
  expect((await world.askForCode(id, onlyOrigin)).status).toBe(403);
  expect((await world.askForCode(id, { ...BROWSER, "x-bb-cli": "1" })).status).toBe(403);
  expect((await world.askForCode(id, { ...BROWSER, "x-bb-caller-thread": "thr_1" })).status).toBe(403);
  expect((await world.askForCode(id, BROWSER, { kind: "machine", hostId: "host_2" })).status).toBe(403);
  expect((await world.askForCode("nope")).status).toBe(404);
  expect((await world.askForCode(id)).status).toBe(200);
});

test("a code only works for its own request", async () => {
  const world = await setup();
  const first = world.run("ppc_set_remote_status", { campaign: 1 }, WHY);
  const firstCard = await world.card();
  void world.run("ppc_set_remote_status", { campaign: 2 }, WHY);
  await vi.waitFor(() => expect(world.cards()).toHaveLength(2), { timeout: 10_000 });
  const { code } = (await (await world.askForCode(requestId(world.cards()[1]!))).json()) as { code: string };
  await world.askForCode(requestId(firstCard));
  world.harness.behavior.submitInteraction(firstCard.id, { decision: "approve", code });
  expect(await first).toMatchObject({ exitCode: 1 });
  expect(world.calls()).toEqual([]);
});

test("the same call twice shares one card and runs once", async () => {
  const world = await setup();
  const both = [world.run("ppc_set_remote_status", { a: 1, b: 2 }, WHY), world.run("ppc_set_remote_status", { b: 2, a: 1 }, WHY)];
  await world.card();
  await new Promise((resolve) => setTimeout(resolve, 300));
  await approve(world);
  for (const result of await Promise.all(both)) expect(result).toMatchObject({ exitCode: 0 });
  expect(world.calls()).toHaveLength(1);
});

test("a late answer still runs, and the thread is told without the content", async () => {
  const world = await setup();
  const early = await world.run("ppc_set_remote_status", { campaign: 7 }, [...WHY, "--wait", "0"]);
  expect(early).toMatchObject({ exitCode: 0, stdout: expect.stringContaining("Not run yet") });
  const id = requestId(await world.card());
  await approve(world);
  await vi.waitFor(() => expect(world.messages()).toHaveLength(1), { timeout: 10_000 });
  expect(world.messages()[0]).toContain(`bb cli-manager result ${id}`);
  expect(world.messages()[0]).not.toContain("campaign");
  expect(await world.harness.behavior.runCli(["result", id])).toMatchObject({ exitCode: 0, stdout: expect.stringContaining('"campaign":7') });
});

test("a restart leaves an unanswered request not run", async () => {
  const world = await setup();
  await world.run("ppc_set_remote_status", {}, [...WHY, "--wait", "0"]);
  const id = requestId(await world.card());
  const next = await world.harness.lifecycle.reload(world.plugin);
  hosts.push({ dispose: () => next.harness.lifecycle.dispose() });
  expect(await next.harness.behavior.runCli(["result", id])).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("Nothing was run") });
  expect(world.calls()).toEqual([]);
});

test("a restart during a call says the outcome is unknown", async () => {
  const world = await setup();
  await world.run("ppc_set_remote_status", { hang: true }, [...WHY, "--wait", "0"]);
  const id = requestId(await world.card());
  await approve(world);
  await vi.waitFor(() => expect(world.calls()).toHaveLength(1), { timeout: 10_000 });
  const next = await world.harness.lifecycle.reload(world.plugin);
  hosts.push({ dispose: () => next.harness.lifecycle.dispose() });
  await new Promise((resolve) => setTimeout(resolve, 500)); // let the old call finish dying
  expect(await next.harness.behavior.runCli(["result", id])).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("Check Search Atlas before trying again") });
  expect(world.calls()).toHaveLength(1);
});

test("nothing is asked for a call that can't be approved or can't work", async () => {
  const world = await setup();
  expect(await world.run("ppc_set_remote_status")).toMatchObject({ stderr: expect.stringContaining("--why") });
  expect(await world.harness.behavior.runCli(["run", "searchatlas", "ppc_set_remote_status", ...WHY])).toMatchObject({ stderr: expect.stringContaining("BB thread") });
  expect(await world.run("ppc_set_remote_statu", {}, WHY)).toMatchObject({ stderr: expect.stringContaining("no tool named") });
  expect(await world.run("ppc_set_remote_status", { text: "x".repeat(50_000) }, WHY)).toMatchObject({ stderr: expect.stringContaining("too large") });
  expect(await world.harness.behavior.runCli(["run", "searchatlas", "get_balance", "--args", "{oops"])).toMatchObject({ stderr: expect.stringContaining("not valid JSON") });
  expect(world.cards()).toHaveLength(0);
  expect(world.calls()).toEqual([]);
});

test("the card spells out characters that could mislead", async () => {
  const world = await setup();
  void world.run("ppc_set_remote_status", { name: "a\u202eb" }, ["--why", "safe\u200b"]);
  expect((await world.card()).payload).toMatchObject({ why: "safe\\u200b", input: expect.stringContaining("a\\u202eb") });
});

test("the test card runs nothing", async () => {
  const world = await setup();
  const running = world.cli("test-card");
  await approve(world);
  expect(await running).toMatchObject({ exitCode: 0, stdout: expect.stringContaining("The card works") });
  expect(world.calls()).toEqual([]);
});

test("find and show say whether a tool asks", async () => {
  const world = await setup();
  const found = await world.harness.behavior.runCli(["find", "campaign"]);
  expect(found.stdout).toMatch(/searchatlas\.ppc_list_campaigns\(\) {2}\[runs freely\]/);
  expect(found.stdout).toMatch(/searchatlas\.ppc_set_remote_status\(\) {2}\[asks the user\]/);
  expect((await world.harness.behavior.runCli(["show", "searchatlas", "ppc_set_remote_status"])).stdout).toContain("Asks the user first");
});

// ---- more than one app ----

const PAID = ["paid-media", "https://media.test/mcp"];

async function addPaidMedia(world: World) {
  const adding = world.cli("add", ...PAID, "--name", "Paid Media", "--why", "To read ad results.");
  await approve(world);
  expect(await adding).toMatchObject({ exitCode: 0, stdout: expect.stringContaining("bb cli-manager sign-in paid-media") });
}

test("adding an app shows its address, and a no adds nothing", async () => {
  const world = await setup();
  const adding = world.cli("add", ...PAID, "--name", "Paid Media", "--why", "To read ad results.");
  const card = await world.card();
  expect(card.payload).toMatchObject({ heading: "Connect Paid Media?", input: PAID[1], why: "To read ad results." });
  world.harness.behavior.cancelInteraction(card.id);
  expect(await adding).toMatchObject({ exitCode: 1 });
  expect((await world.cli("list")).stdout).not.toContain("paid-media");
});

test.each([
  ["Paid Media", "https://media.test/mcp", "short name"],
  ["cli-manager", "https://media.test/mcp", "short name"],
  ["media", "http://media.test/mcp", "https://"],
  ["media", "https://user:pass@media.test/mcp", "password or key"],
  ["media", "https://media.test/mcp?api_key=1", "password or key"],
  ["searchatlas", "https://media.test/mcp", "already uses"],
  ["media", "https://mcp.searchatlas.com/mcp/", "already uses"],
])("adding %s at %s is refused without a card", async (id, url, message) => {
  const world = await setup();
  expect(await world.cli("add", id, url, "--why", "x")).toMatchObject({ exitCode: 1, stderr: expect.stringContaining(message) });
  expect(world.cards()).toHaveLength(0);
});

test("an app can't take another app's name", async () => {
  const world = await setup();
  const result = await world.cli("add", ...PAID, "--name", "search atlas", "--why", "x");
  expect(result).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("already uses") });
});

test("every tool in a new app asks, even one reviewed for another app", async () => {
  const world = await setup();
  await addPaidMedia(world);
  const running = world.run("get_balance", {}, WHY, "paid-media");
  const card = await world.card();
  expect(card.payload).toMatchObject({ heading: "Run this in Paid Media?", target: "Paid Media · media.test" });
  world.harness.behavior.cancelInteraction(card.id);
  expect(await running).toMatchObject({ exitCode: 1 });
  expect(world.calls("paid-media")).toEqual([]);
  expect(await world.run("get_balance")).toMatchObject({ exitCode: 0 }); // still free in Search Atlas
});

test("calls at the same time reach only their own app", async () => {
  const world = await setup();
  await addPaidMedia(world);
  const allowing = world.cli("allow", "paid-media", "get_balance", "--why", "Reads the balance.");
  await approve(world);
  await allowing;
  const turns = [1, 2, 3].flatMap((n) => [world.run("get_balance", { n }), world.run("get_balance", { n: n * 10 }, [], "paid-media")]);
  for (const result of await Promise.all(turns)) expect(result).toMatchObject({ exitCode: 0 });
  const seen = (app: string) => world.calls(app).map((call) => (call.arguments as { n: number }).n).sort((a, b) => a - b);
  expect(seen("searchatlas")).toEqual([1, 2, 3]);
  expect(seen("paid-media")).toEqual([10, 20, 30]);
});

test("a tool runs freely only after the user agrees, and ask-first undoes it", async () => {
  const world = await setup();
  const refused = world.cli("allow", "searchatlas", "se_study_keyword", "brand_new_tool", "--why", "Only reads.");
  const card = await world.card();
  expect(card.payload).toMatchObject({ heading: "Stop asking you about these 2 tools?", input: expect.stringContaining("se_study_keyword") });
  world.harness.behavior.cancelInteraction(card.id);
  await refused;
  expect((await world.cli("show", "searchatlas", "se_study_keyword")).stdout).toContain("Asks the user first");

  const agreed = world.cli("allow", "searchatlas", "se_study_keyword", "--why", "Only reads.");
  await approve(world);
  expect(await agreed).toMatchObject({ exitCode: 0 });
  expect(await world.run("se_study_keyword")).toMatchObject({ exitCode: 0 });

  await world.cli("ask-first", "searchatlas", "se_study_keyword", "get_balance");
  for (const tool of ["se_study_keyword", "get_balance"])
    expect((await world.cli("show", "searchatlas", tool)).stdout).toContain("Asks the user first");
});

test("only the user gives an app more access, while making it stricter needs no card", async () => {
  const world = await setup();
  await addPaidMedia(world);
  const access = (level: string, ...apps: string[]) => world.cli("access", level, ...apps, "--why", "You asked for no cards.");
  expect(await access("total", "searchatlas")).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("isn't a level") });

  const refused = access("full", "searchatlas", "paid-media");
  const card = await world.card();
  expect(card.payload).toMatchObject({ heading: "Give agents full access to Search Atlas and Paid Media?", action: "full access", input: expect.stringContaining("Paid Media · media.test") });
  world.harness.behavior.cancelInteraction(card.id);
  expect(await refused).toMatchObject({ exitCode: 1 });
  expect((await world.run("ppc_set_remote_status")).stderr).toContain("--why");

  const given = access("full", "searchatlas", "paid-media");
  await approve(world);
  expect(await given).toMatchObject({ exitCode: 0, stdout: expect.stringContaining("full access") });
  for (const app of ["searchatlas", "paid-media"]) expect(await world.run("ppc_set_remote_status", {}, [], app)).toMatchObject({ exitCode: 0 });
  expect((await world.cli("find", "campaign")).stdout).toMatch(/Each of these: runs freely\.[^]*searchatlas\.ppc_set_remote_status\(\)\n/);

  expect(await access("risky", "searchatlas")).toMatchObject({ exitCode: 0 });
  expect((await world.run("ppc_set_remote_status")).stderr).toContain("--why");
  expect(await world.run("brand_new_tool")).toMatchObject({ exitCode: 0 });
  expect(world.cards()).toHaveLength(0);
});

test("a tool the user switched off while the card to allow it was open stays off", async () => {
  const world = await setup();
  const asked = world.cli("allow", "searchatlas", "se_study_keyword", "--why", "Only reads.");
  await world.card();
  expect((await world.change({ do: "rule", app: "searchatlas", tool: "se_study_keyword", choice: "off" })).status).toBe(200);
  await approve(world);
  expect((await asked).stderr).toContain("The user switched se_study_keyword off");
  expect((await world.run("se_study_keyword")).stderr).toContain("The user switched se_study_keyword off");
  // and for a version from before "off" existed, it asks
  const saved = JSON.parse(readFileSync(join(world.directory, "apps.json"), "utf8")) as { rules: object };
  expect(saved.rules).toMatchObject({ searchatlas: { se_study_keyword: false } });
});

test.each(["ppc_get_keyword_bid", "se_get_links"])("%s can't be freed, because the app marks it", async (tool) => {
  const world = await setup();
  const result = await world.cli("allow", "searchatlas", tool, "--why", "x");
  expect(result).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("Always allow button") });
  expect(world.cards()).toHaveLength(0);
});

test("removing an app asks, then deletes its folder and what ran freely", async () => {
  const world = await setup();
  await addPaidMedia(world);
  await world.cli("find", "balance"); // makes the app's folder
  const folder = join(world.directory, "apps", "paid-media");
  expect(existsSync(folder)).toBe(true);
  const removing = world.cli("remove", "paid-media", "--why", "No longer used.");
  await approve(world);
  expect(await removing).toMatchObject({ exitCode: 0, stdout: expect.stringContaining("disconnected") });
  expect(existsSync(folder)).toBe(false);
  expect(await world.run("get_balance", {}, WHY, "paid-media")).toMatchObject({ stderr: expect.stringContaining('no app "paid-media"') });
});

test("find looks in every app, or only the one named", async () => {
  const world = await setup();
  await addPaidMedia(world);
  const everywhere = (await world.cli("find", "balance")).stdout;
  expect(everywhere).toMatch(/searchatlas\.get_balance\(\) {2}\[runs freely\]/);
  expect(everywhere).toMatch(/paid_media\.get_balance\(\) {2}\[asks the user\]/);
  expect((await world.cli("find", "balance", "--app", "paid-media")).stdout).not.toContain("searchatlas");
});

test("list says how each app is set up and what is waiting", async () => {
  const world = await setup();
  await world.run("ppc_set_remote_status", {}, [...WHY, "--wait", "0"]);
  const { stdout } = await world.cli("list");
  expect(stdout).toContain("Connected. 8 tools: 2 run freely, 6 ask the user first. The user set it to ask about everything.");
  expect(stdout).toMatch(/searchatlas ppc_set_remote_status {2}waiting/);
});

// ---- the section beside the chat ----

const appsIn = async (world: World, threadId: string) =>
  ((await world.harness.behavior.callRpc("apps", { threadId })) as { apps: Array<{ id: string; tools: number | null; on: boolean }> }).apps;

test("the section shows an app's tools once it has been reached", async () => {
  const world = await setup();
  expect(await appsIn(world, "thr_1")).toEqual([]); // the built-in app isn't theirs until it has worked
  await world.cli("find", "balance");
  expect(await appsIn(world, "thr_1")).toMatchObject([{ id: "searchatlas", tools: 8, on: true }]);
});

test("an app switched off in one chat can't be used there, but still works in others", async () => {
  const world = await setup();
  const flip = (on: boolean, headers: Record<string, string> = BROWSER) => world.change({ do: "use-in-chat", threadId: "thr_1", app: "searchatlas", on }, headers);
  await flip(false);
  for (const args of [["run", "searchatlas", "get_balance"], ["show", "searchatlas", "get_balance"], ["find", "balance", "--app", "searchatlas"]])
    expect(await world.cli(...args)).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("switched Search Atlas off in this thread") });
  expect((await world.cli("list")).stdout).toContain("switched Search Atlas off");
  expect(world.calls()).toEqual([]);
  await world.harness.behavior.runCli(["find", "balance"], { threadId: "thr_2" } as never);
  expect(await appsIn(world, "thr_1")).toMatchObject([{ on: false }]);
  expect(await appsIn(world, "thr_2")).toMatchObject([{ on: true }]);
  expect(await world.harness.behavior.runCli(["run", "searchatlas", "get_balance"], { threadId: "thr_2" } as never)).toMatchObject({ exitCode: 0 });

  // only the user can switch it back on
  expect((await flip(true, { ...BROWSER, "x-bb-cli": "1" })).status).toBe(403);
  expect(await world.run("get_balance")).toMatchObject({ exitCode: 1 });
  await flip(true);
  expect(await world.run("get_balance")).toMatchObject({ exitCode: 0 });

  // and a card that was already open doesn't get round it
  const asked = world.run("ppc_set_remote_status", {}, WHY);
  await world.card();
  await flip(false);
  await approve(world);
  expect((await asked).stderr).toContain("switched Search Atlas off in this thread");
  expect(world.calls().some(({ name }) => name === "ppc_set_remote_status")).toBe(false);
});
