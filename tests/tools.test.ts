// The two tools an agent has besides the command, and what it reads when a card is open.
import { expect, test, vi } from "vitest";
import { toolsCalled } from "../lib/box";
import { setup } from "./code-world";

const FIND = "cli_manager_find";
const CODE = "cli_manager_code";
const why = "Pauses the winter campaigns.";

test("a chat gets the tools once an app is ready in it, and always the skill", async () => {
  const world = await setup();
  const named = async (threadId?: string) => {
    const { tools, skills } = await world.session(threadId);
    return { tools: tools.map(({ name }) => name), skills };
  };
  expect(await named()).toEqual({ tools: [], skills: ["cli-manager"] });
  await world.cli("list"); // signs the stand-in in
  expect(await named()).toEqual({ tools: [FIND, CODE], skills: ["cli-manager"] });
  await world.change({ do: "use-in-chat", threadId: "thr_2", app: "searchatlas", on: false });
  expect((await named("thr_2")).tools).toEqual([]);
});

test("search says what the command says, and an exact name gives the whole description", async () => {
  const world = await setup();
  const { text, isError } = await world.tool(FIND, { words: "ppc  campaigns" });
  expect(isError).toBe(false);
  expect(`${text}\n`).toBe((await world.cli("find", "ppc", "campaigns")).stdout);
  const shown = await world.tool(FIND, { words: "get_balance", app: "searchatlas" });
  expect(`${shown.text}\n`).toBe((await world.cli("show", "searchatlas", "get_balance")).stdout);
  expect(await world.tool(FIND, { words: "balance", app: "nothing" })).toMatchObject({ isError: true, text: expect.stringMatching(/There is no app "nothing"[\s\S]*Apps in CLI Manager: searchatlas/) });
  expect(await world.tool(FIND, { words: " " })).toMatchObject({ isError: true });
});

test("a script gives its result straight back, and an error is one", async () => {
  const world = await setup([], { files: { "/work/sites.json": '{"sites":["One","Two"]}' } });
  expect(await world.tool(CODE, { script: `return (await searchatlas.get_balance({ page: 2 })).got.page` })).toEqual({ text: "2", isError: false, letGo: false });
  expect((await world.tool(CODE, { script: "return data.sites.length", data: "sites.json" })).text).toBe("2"); // from the workspace
  expect(await world.tool(CODE, { script: "throw new Error('oops')" })).toMatchObject({ isError: true, text: expect.stringContaining("oops") });
  expect(await world.tool(CODE, { script: "return data", data: "gone.json" })).toMatchObject({ isError: true, text: "/work/gone.json can't be read: no such file" });
  expect(world.messages()).toEqual([]);
});

test("a long answer says how to read the rest with the tool", async () => {
  const world = await setup();
  const { text } = await world.tool(CODE, { script: "return await searchatlas.get_balance({ rows: 2000 })" });
  const id = /cli_manager_code\({ script: "return data\.…", data: "(\w{8})" }\)/.exec(text)![1]!;
  expect((await world.tool(CODE, { script: "return data.rows.at(-1).name", data: id })).text).toBe("Site number 1999");
  expect(world.calls()).toHaveLength(1);
});

test("a tool that asks needs a reason before anything runs", async () => {
  const world = await setup();
  await world.cli("list");
  const { text, isError, letGo } = await world.tool(CODE, { script: "await searchatlas.get_balance(); await searchatlas.ppc_set_remote_status({ campaign: 1 })" });
  expect({ isError, letGo }).toEqual({ isError: true, letGo: false });
  expect(text).toContain("`why` in the tool");
  expect(world.calls()).toEqual([]);
});

test("BB lets the agent go on when a card opens, and gets the result once it is answered", async () => {
  const world = await setup();
  // The lookup first, so the card opens from what an app and the box said, not from the call itself.
  const running = world.tool(CODE, {
    script: `await searchatlas.get_balance();
      const first = await searchatlas.ppc_set_remote_status({ campaign: 9 });
      const second = await searchatlas.ppc_set_remote_status({ campaign: first.got.campaign + 1 });
      return second.got.campaign`,
    why,
  });
  await world.approve();
  await vi.waitFor(() => expect(world.calls()).toHaveLength(2), { timeout: 10_000 });
  await world.approve();
  // Named, since the agent may have several of these open.
  expect(await running).toEqual({ text: expect.stringMatching(/^Script \w{8} \(Pauses the winter campaigns\.\) finished\.\n10$/), isError: false, letGo: true });
  expect(world.messages()).toEqual([]); // BB passes the result on, so nothing is said twice
});

test("a no reaches an agent that is waiting for it", async () => {
  const world = await setup();
  const running = world.tool(CODE, { script: "return await searchatlas.ppc_set_remote_status({ campaign: 9 })", why });
  world.cancel((await world.card()).id);
  // BB would keep an error to itself while the agent is idle.
  expect(await running).toMatchObject({ isError: false, letGo: true, text: expect.stringMatching(/^Script \w{8} \(Pauses the winter campaigns\.\) stopped before the end\.\nThe user said no/) });
  expect(world.messages()).toEqual([]);
});

test("with a card open the call stays open past the wait, and without one the script ends", async () => {
  const world = await setup();
  await world.cli("list");
  vi.useFakeTimers({ toFake: ["setTimeout"], shouldAdvanceTime: true });
  try {
    let isBack = false;
    const waiting = world.tool(CODE, { script: "return (await searchatlas.ppc_set_remote_status({ campaign: 9 })).got.campaign", why }).finally(() => (isBack = true));
    await world.card();
    await vi.advanceTimersByTimeAsync(241_000);
    expect(isBack).toBe(false);
    await world.approve();
    expect((await waiting).text).toMatch(/finished\.\n9$/);

    await world.change({ do: "access", app: "searchatlas", access: "full" });
    const script = "await searchatlas.ppc_set_remote_status({ campaign: 1 }); await searchatlas.get_balance({ hang: true })";
    const slow = world.tool(CODE, { script });
    await vi.waitFor(() => expect(world.calls()).toHaveLength(3), { timeout: 10_000 });
    await vi.advanceTimersByTimeAsync(241_000);
    expect(await slow).toMatchObject({ isError: true, letGo: false, text: expect.stringMatching(/ran for 4 minutes, so it was stopped[\s\S]*- ppc_set_remote_status {"campaign":1}: done/) });
    expect((await world.code(script)).stderr).toContain("Not started"); // the longer way doesn't send it again either
    expect(world.messages()).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

test("a script that was cut off after it sent something says so before it starts again", async () => {
  const world = await setup();
  await world.cli("list");
  expect(await world.change({ do: "access", app: "searchatlas", access: "full" })).toBe(200);
  const lookup = { script: "return await searchatlas.get_balance({ hang: true })" };
  const change = { script: "return await searchatlas.ppc_set_remote_status({ campaign: 5, hang: true })" };
  const before = world.calls().length;
  const other = `${change.script} // the same, from a shell`;
  void world.tool(CODE, lookup);
  void world.tool(CODE, change);
  void world.code(other);
  await vi.waitFor(() => expect(world.calls()).toHaveLength(before + 3), { timeout: 10_000 });
  await world.restart();

  const again = await world.tool(CODE, change);
  expect(again).toMatchObject({ isError: true, text: expect.stringMatching(/^Not started\. This same script was cut off earlier\./) });
  expect(again.text).toContain('- ppc_set_remote_status {"campaign":5,"hang":true}: sent, but no clear answer');
  expect((await world.code(other)).stderr).toContain("Not started");
  expect(world.calls()).toHaveLength(before + 3);
  expect((await world.tool(CODE, { script: "return (await searchatlas.ppc_set_remote_status({ campaign: 6 })).got.campaign" })).text).toBe("6");
  expect((await world.tool(CODE, change)).text).toContain("Not started"); // also the second time
  // A lookup can just run again, and the rest once the agent says so.
  for (const script of [lookup.script, `// again\n${change.script}`]) {
    const sent = world.calls().length;
    void world.tool(CODE, { script });
    await vi.waitFor(() => expect(world.calls()).toHaveLength(sent + 1), { timeout: 10_000 });
  }
});

test("the same script twice at once: what either of them sent counts after a restart", async () => {
  const world = await setup();
  await world.cli("list");
  await world.change({ do: "access", app: "searchatlas", access: "full" });
  const script = "return await searchatlas.ppc_set_remote_status({ campaign: 5, hang: true })";
  void world.tool(CODE, { script: `${script};` });
  void world.tool(CODE, { script: `${script};` });
  await vi.waitFor(() => expect(world.calls()).toHaveLength(2), { timeout: 10_000 });
  await world.restart();
  const again = await Promise.all([world.tool(CODE, { script: `${script};` }), world.tool(CODE, { script: `${script};` })]);
  for (const { text } of again) expect(text.match(/sent, but no clear answer/g)).toHaveLength(2);
  expect(world.calls()).toHaveLength(2);
});

test("whoever was told to wait for a message gets one after a restart", async () => {
  const world = await setup();
  await world.cli("list");
  const { stdout } = await world.code("return await searchatlas.get_balance({ hang: true })", "--wait", "1");
  const id = /Script (\w{8}) isn't finished/.exec(stdout!)![1]!;
  void world.tool(CODE, { script: "return await searchatlas.get_balance({ hang: true, n: 2 })" }); // BB tells this one itself
  await vi.waitFor(() => expect(world.calls()).toHaveLength(2), { timeout: 10_000 });
  await world.restart();
  await vi.waitFor(() => expect(world.messages()).toHaveLength(1), { timeout: 5_000 });
  expect(world.messages()[0]).toContain(`Script ${id} stopped before the end`);
  expect((await world.cli("result", id)).stderr).toContain("BB or CLI Manager restarted");
  await world.restart(); // it is said once
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(world.messages()).toEqual([]);
});

test("one app's tool that is off doesn't hide another app's tool by the same name", async () => {
  const world = await setup([{ id: "paid-media", name: "Paid Media", url: "https://media.test/mcp" }]);
  await world.cli("list");
  await world.change({ do: "rule", app: "paid-media", tool: "get_balance", choice: "off" });
  expect(await world.tool(FIND, { words: "get_balance" })).toMatchObject({ isError: false, text: expect.stringMatching(/In a script: searchatlas\.get_balance\(\)[\s\S]*switched get_balance off/) });
  expect(await world.tool(FIND, { words: "get_balance", app: "paid-media" })).toMatchObject({ isError: true });
});

test("a script's tools are told apart by the whole name of their app", () => {
  expect([...toolsCalled("await mycrm.lookup(); await my.crm.lookup()", "crm")]).toEqual([]);
  expect([...toolsCalled('crm.lookup (1); apps.crm["b-c"](2); apps["crm"].d(3); crm.notCalled', "crm")]).toEqual(["lookup", "b-c", "d"]);
  expect([...toolsCalled("paid_media.x(); apps['paid-media'].y()", "paid-media")]).toEqual(["x", "y"]);
});

test("Stop in the chat ends a script even after an approval, and closes its card", async () => {
  const world = await setup();
  const stop = new AbortController();
  const script = "await searchatlas.ppc_set_remote_status({ campaign: 1 }); await sleep(1500); await searchatlas.get_balance(); return 1";
  void world.tool(CODE, { script, why }, { signal: stop.signal });
  await world.approve();
  await vi.waitFor(() => expect(world.calls()).toHaveLength(1), { timeout: 10_000 });
  stop.abort();
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  expect(world.calls()).toHaveLength(1);

  const other = new AbortController();
  void world.tool(CODE, { script: "return await searchatlas.ppc_set_remote_status({ campaign: 2 })", why }, { signal: other.signal });
  await world.card();
  other.abort();
  await vi.waitFor(() => expect(world.cards()).toHaveLength(0));
  expect(world.calls()).toHaveLength(1);
  expect(world.messages()).toEqual([]);
});

test("Stop in the chat ends a script that runs without a card, and nothing is said in the chat", async () => {
  const world = await setup();
  await world.cli("list");
  await world.change({ do: "access", app: "searchatlas", access: "full" });
  const stop = new AbortController();
  const running = world.tool(
    CODE,
    { script: "await searchatlas.ppc_set_remote_status({ campaign: 1 }); await sleep(3000); await searchatlas.ppc_set_remote_status({ campaign: 2 }); return 1" },
    { signal: stop.signal },
  );
  await vi.waitFor(() => expect(world.calls()).toHaveLength(1), { timeout: 10_000 });
  stop.abort();
  await running;
  await new Promise((resolve) => setTimeout(resolve, 3_500));
  expect(world.calls()).toHaveLength(1);
  expect(world.messages()).toEqual([]);
});
