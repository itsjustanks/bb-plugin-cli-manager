// What a script may do, and what the user sees before it does it.
import { expect, test, vi } from "vitest";
import { setup, WHY } from "./code-world";

test("lookups run at once, over one connection, and only the result comes back", async () => {
  const world = await setup();
  const result = await world.code(`
    const all = await Promise.all([1, 2, 3, 4, 5, 6].map((page) => searchatlas.get_balance({ page })));
    return { pages: all.map((one) => one.got.page), tool: all[0].ran };
  `);
  expect(result).toMatchObject({ exitCode: 0, stdout: '{"pages":[1,2,3,4,5,6],"tool":"get_balance"}\n' });
  expect(world.cards()).toHaveLength(0);
  expect(world.calls()).toHaveLength(6);
  expect(world.connections()).toBe(2); // one to read the tool list, one for all six calls
});

test("actions asked for together share one card that lists each of them", async () => {
  const world = await setup();
  const running = world.code(
    `const { ran } = await searchatlas.ppc_list_campaigns();
     const done = await Promise.all([7, 8].map((campaign) => searchatlas.ppc_set_remote_status({ campaign, status: "PAUSED" })));
     return [ran, ...done.map((one) => one.got.campaign)];`,
    ...WHY,
  );
  const { payload } = await world.card();
  expect(payload).toMatchObject({
    heading: "Run these 2 actions in Search Atlas?",
    action: "ppc_set_remote_status × 2",
    reason: "May change ads or ad settings",
    why: WHY[1],
  });
  expect(payload.input).toBe(
    '1. ppc_set_remote_status\n{\n  "campaign": 7,\n  "status": "PAUSED"\n}\n\n2. ppc_set_remote_status\n{\n  "campaign": 8,\n  "status": "PAUSED"\n}',
  );
  expect(world.calls().map(({ name }) => name)).toEqual(["ppc_list_campaigns"]); // nothing risky yet
  await world.approve();
  expect(await running).toMatchObject({ exitCode: 0, stdout: '["ppc_list_campaigns",7,8]\n' });
  expect(world.calls().slice(1).map((call) => call.arguments)).toEqual([
    { campaign: 7, status: "PAUSED" },
    { campaign: 8, status: "PAUSED" },
  ]);
  expect(world.messages()).toEqual([]);
});

test("an approval covers that card only: a later action asks again", async () => {
  const world = await setup();
  const running = world.code(
    `await searchatlas.ppc_set_remote_status({ campaign: 1 });
     await searchatlas.ppc_set_remote_status({ campaign: 1 });
     return "both";`,
    ...WHY,
  );
  await world.approve();
  await vi.waitFor(() => expect(world.calls()).toHaveLength(1), { timeout: 10_000 });
  const second = await world.card();
  expect(second.payload.heading).toBe("Run this in Search Atlas?");
  world.cancel(second.id);
  const result = await running;
  expect(result).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("The user said no") });
  expect(result.stderr).toContain("Already sent before it stopped:\n- ppc_set_remote_status");
  expect(world.calls()).toHaveLength(1);
});

test("a no ends the script, so it can't try something else", async () => {
  const world = await setup();
  const running = world.code(
    `try { await searchatlas.dpr_send_outreach_email({ to: "a" }); } catch {}
     await searchatlas.get_balance({ after: true });
     return "carried on";`,
    ...WHY,
  );
  world.cancel((await world.card()).id);
  expect(await running).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("The user said no") });
  expect(world.calls()).toEqual([]);
});

test("one failed action doesn't hide the others, and the script hears which failed", async () => {
  const world = await setup();
  const running = world.code(
    `const done = await Promise.allSettled([{ n: 1 }, { n: 2, fail: true }, { n: 3 }].map((args) => searchatlas.se_study_keyword(args)));
     return done.map((one) => one.value?.got.n ?? one.reason.message);`,
    ...WHY,
  );
  await world.approve();
  expect((await running).stdout).toBe('[1,"se_study_keyword: stub failure",3]\n');
});

test("an action without --why, or outside a thread, never reaches the user or the app", async () => {
  const world = await setup();
  expect(await world.code(`await searchatlas.ppc_set_remote_status({ campaign: 1 })`)).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("--why") });
  expect(world.cards()).toHaveLength(0);
  expect(world.calls()).toEqual([]);
});

test("the card spells out characters nobody can see", async () => {
  const world = await setup();
  void world.code(`return await searchatlas.ppc_set_remote_status({ name: "a\\u{e0041}\\u3164\\u200b\\u00a0b" })`, ...WHY);
  expect((await world.card()).payload.input).toBe('{\n  "name": "a\\u{e0041}\\u3164\\u200b\\u00a0b"\n}');
});

test("actions the script didn't wait for don't run, and it says so", async () => {
  const world = await setup();
  const { stdout } = await world.code(`searchatlas.ppc_set_remote_status({ campaign: 1 }); return "end";`, ...WHY);
  expect(stdout).toContain("end\n\nNot run: ppc_set_remote_status");
  expect(world.cards()).toHaveLength(0);
  expect(world.calls()).toEqual([]);
});

test("an app switched off in this thread can't be used from a script", async () => {
  const world = await setup();
  await world.cli("list"); // reads the tool list
  const { stdout, stderr } = await world.code(`return await apps["paid-media"].x()`);
  expect(`${stdout ?? ""}${stderr ?? ""}`).toContain("paid-media");
});

test("when the wait is over the card stays open, the script goes on, and one message says how it ended", async () => {
  const world = await setup();
  const early = await world.code(`return (await searchatlas.ppc_set_remote_status({ campaign: 9 })).got`, ...WHY, "--wait", "2");
  const id = /Script (\w{8}) isn't finished/.exec(early.stdout!)![1]!;
  await world.approve();
  await vi.waitFor(() => expect(world.messages()).toHaveLength(1), { timeout: 10_000 });
  expect(world.messages()[0]).toContain(`Script ${id} finished`);
  expect((await world.cli("result", id)).stdout).toBe('{"campaign":9}\n');
});

test("a restart while an approved action runs says it was sent", async () => {
  const world = await setup();
  const early = await world.code(`return await searchatlas.ppc_set_remote_status({ campaign: 5, hang: true })`, ...WHY, "--wait", "1");
  const id = /Script (\w{8}) isn't finished/.exec(early.stdout!)![1]!;
  await world.approve();
  await vi.waitFor(() => expect(world.calls()).toHaveLength(1), { timeout: 10_000 });
  await world.restart();
  const { stderr } = await world.cli("result", id);
  expect(stderr).toContain('ppc_set_remote_status {"campaign":5,"hang":true}: sent, but no clear answer');
  expect(world.calls()).toHaveLength(1);
});
