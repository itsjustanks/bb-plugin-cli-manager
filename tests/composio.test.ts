// Composio behind CLI Manager, from the page's one click to a script.
import { expect, test } from "vitest";
import { setup } from "./code-world";

const COMPOSIO = { id: "composio", name: "Composio", url: "https://composio.test/mcp" };
const BATCH = "COMPOSIO_MULTI_EXECUTE_TOOL";
const why = ["--why", "Tells Ana the report is ready."];
const send = { tool_slug: "GMAIL_SEND_EMAIL", arguments: { recipient_email: "ana@b.test", body: "Ready" } };
const fetchMail = { tool_slug: "GMAIL_FETCH_EMAILS", arguments: { query: "is:unread" } };
const input = (...tools: object[]) => JSON.stringify({ tools, sync_response_to_workbench: false });

/** Composio, connected, with its lookups allowed on the page. */
async function ready() {
  const world = await setup([COMPOSIO]);
  await world.cli("list");
  expect(await world.change({ do: "allow-lookups", app: "composio" })).toBe(200);
  const sent = () => world.calls("composio").filter(({ name }) => name === BATCH);
  return { ...world, sent, run: (tools: string, ...more: string[]) => world.cli("run", "composio", BATCH, "--args", tools, ...more) };
}

test("one click on the page allows the lookups, and nothing else", async () => {
  const world = await setup([COMPOSIO]);
  await world.cli("list");
  const shown = async () => (await world.overview()).apps.find(({ id }) => id === "composio");
  expect(await shown()).toMatchObject({ tools: { total: 6, free: 0, inside: 0 }, lookupsToAllow: 2, insideToAllow: 2 });
  await world.change({ do: "allow-lookups", app: "composio" });
  expect(await shown()).toMatchObject({ tools: { free: 2, inside: 2 }, lookupsToAllow: 0, insideToAllow: 0 });
  const rules = Object.fromEntries((await world.tools("composio")).map(({ name, rule }) => [name, rule]));
  expect(rules).toMatchObject({ COMPOSIO_SEARCH_TOOLS: "free", [BATCH]: "inside", COMPOSIO_MANAGE_CONNECTIONS: "inside", COMPOSIO_REMOTE_WORKBENCH: "locked", COMPOSIO_PROXY_EXECUTE: "locked" });
  expect((await world.cli("list")).stdout).toContain("6 tools: 2 run freely, 2 go by the action inside, 2 ask the user first");
  expect((await world.cli("find", "parallel", "--app", "composio")).stdout).toContain("[lookups inside run freely]");
  expect(await world.change({ do: "rule", app: "composio", tool: "COMPOSIO_REMOTE_WORKBENCH", free: true })).toBe(422);
});

test("a lookup inside runs at once, and sending shows a card with the real action", async () => {
  const world = await ready();
  expect(await world.run(input(fetchMail))).toMatchObject({ exitCode: 0, stdout: expect.stringContaining("GMAIL_FETCH_EMAILS") });
  expect(world.cards()).toHaveLength(0);

  expect((await world.run(input(send))).stderr).toContain("Add --why");
  const asked = world.run(input(send), ...why);
  const { payload } = await world.card();
  expect(payload).toMatchObject({ reason: "May contact people", action: `GMAIL_SEND_EMAIL, through ${BATCH}`, description: expect.stringContaining("Sends an email immediately") });
  expect(JSON.parse(payload.input!)).toEqual({ tools: [send], sync_response_to_workbench: false });
  expect(world.sent()).toHaveLength(1); // only the lookup so far
  await world.approve();
  expect(await asked).toMatchObject({ exitCode: 0 });
  expect(world.sent().at(-1)!.arguments).toEqual({ tools: [send], sync_response_to_workbench: false });
});

test("a script runs lookups inside at once, and asks once for the rest", async () => {
  const world = await ready();
  const script = `const run = (...tools) => composio.${BATCH}({ tools, sync_response_to_workbench: false });
    const found = await Promise.all([1, 2, 3].map(() => run(${JSON.stringify(fetchMail)})));
    await Promise.all([run(${JSON.stringify(send)}), run(${JSON.stringify(send)})]);
    return found.length`;
  const asked = world.code(script, ...why);
  const { payload } = await world.card();
  expect(payload).toMatchObject({ heading: "Run these 2 actions in Composio?", reason: "May contact people", action: `GMAIL_SEND_EMAIL, through ${BATCH} × 2` });
  expect(world.sent()).toHaveLength(3);
  expect(world.calls("composio").filter(({ name }) => name === "COMPOSIO_GET_TOOL_SCHEMAS")).toHaveLength(2); // once for each action
  await world.approve();
  expect(await asked).toMatchObject({ exitCode: 0, stdout: "3\n" });
  expect(world.sent()).toHaveLength(5);
});

test("the user can allow one action inside, and take it back on the page", async () => {
  const world = await ready();
  expect((await world.cli("show", "composio", "GMAIL_CREATE_EMAIL_DRAFT")).stdout).toContain("Asks the user first: May contact people");
  expect((await world.cli("allow", "composio", "COMPOSIO_REMOTE_WORKBENCH", ...why)).stderr).toContain("always ask");
  const asked = world.cli("allow", "composio", "GMAIL_CREATE_EMAIL_DRAFT", ...why);
  expect((await world.card()).payload.input).toBe("GMAIL_CREATE_EMAIL_DRAFT\n  Creates a Gmail email draft.");
  await world.approve();
  expect((await asked).stdout).toContain("These now run freely in Composio: GMAIL_CREATE_EMAIL_DRAFT");

  const draft = input({ tool_slug: "GMAIL_CREATE_EMAIL_DRAFT", arguments: { body: "Hi" } });
  expect(await world.run(draft)).toMatchObject({ exitCode: 0 });
  expect((await world.tools("composio")).find(({ name }) => name === "GMAIL_CREATE_EMAIL_DRAFT")).toMatchObject({ rule: "free" });
  expect(await world.change({ do: "rule", app: "composio", tool: "GMAIL_CREATE_EMAIL_DRAFT", free: false })).toBe(200);
  expect((await world.run(draft)).stderr).toContain("Add --why");
  // a name nobody has a rule for can't be slipped in on the page
  expect(await world.change({ do: "rule", app: "composio", tool: "GMAIL_SEND_EMAIL", free: true })).toBe(422);
});

test("what the user set to ask stays that way", async () => {
  const world = await setup([COMPOSIO]);
  await world.cli("list");
  await world.cli("ask-first", "composio", "COMPOSIO_SEARCH_TOOLS");
  await world.change({ do: "allow-lookups", app: "composio" });
  const ruleOf = async (tool: string) => (await world.tools("composio")).find(({ name }) => name === tool)?.rule;
  expect(await ruleOf("COMPOSIO_SEARCH_TOOLS")).toBe("asks");

  const allowed = world.cli("allow", "composio", "GMAIL_CREATE_EMAIL_DRAFT", ...why);
  await world.approve();
  await allowed;
  await world.cli("ask-first", "composio", BATCH);
  expect(await ruleOf(BATCH)).toBe("asks");
  expect(await ruleOf("GMAIL_CREATE_EMAIL_DRAFT")).toBeUndefined();
  expect((await world.cli("run", "composio", BATCH, "--args", input({ tool_slug: "GMAIL_CREATE_EMAIL_DRAFT", arguments: { body: "Hi" } }))).stderr).toContain("Add --why");
});

test.each(["run", "code"] as const)("an action approved in %s isn't sent when the app went away while the card was open", async (command) => {
  const world = await ready();
  const asked = command === "run" ? world.run(input(send), ...why) : world.code(`return await composio.${BATCH}(${input(send)})`, ...why);
  await world.card();
  expect(await world.change({ do: "remove", app: "composio" })).toBe(200);
  await world.approve();
  expect((await asked).stderr).toContain("Composio was disconnected or changed while the card was open");
  expect(world.sent()).toHaveLength(0);
});
