import { createFakePluginHost, makeHostResponse } from "@get-bb/plugin-sdk/testing";
import { afterEach, expect, test, vi } from "vitest";
import type { TokenUse, UseSummary } from "../lib/contract";
import { createPlugin } from "../lib/plugin";
import { byChat, summarise } from "../lib/token-use";
import type { MachineUse, SessionUse, UseRow } from "../lib/use/contract";

const closers: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const row = (group: UseRow["group"], name: string, used: number, uses = 0, loaded = 0): UseRow => ({ group, name, uses, loaded, used });
const use = (rows: UseRow[], sessions: SessionUse[] = []): MachineUse => {
  const tokens = rows.reduce((total, { loaded, used }) => total + loaded + used, 0);
  return { tokens, cached: tokens / 2, steps: 2, rows, sessions };
};
const session = (id: string, tokens: number, more: Partial<SessionUse> = {}): SessionUse => ({ id, agent: "Codex", tokens, steps: 1, lastAt: 1, groups: { talk: tokens }, ...more });
const asIs = ({ name }: { name: string }) => name;

test("figures from several machines, and several names for one connector, become one", () => {
  const names: Record<string, string> = { acme_work: "Work", other: "Work" };
  const total = summarise([use([row("apps", "acme_work", 100, 2, 10), row("talk", "Replies", 40)]), use([row("apps", "other", 5, 1)])], ({ name }) => names[name] ?? name)!;
  expect(total).toMatchObject({ tokens: 155, steps: 4 });
  expect(total.groups.map(({ id, tokens }) => [id, tokens])).toEqual([["apps", 115], ["talk", 40]]);
  expect(total.groups[0]!.items).toEqual([{ name: "Work", uses: 3, loaded: 10, used: 105 }]);
  expect(summarise([], asIs)).toBeNull();
});

test("a long list keeps the largest and the largest unused ones, and counts the rest", () => {
  const used = Array.from({ length: 50 }, (_, index) => row("skills", `used-${index}`, 1_000 - index, 1, 5));
  const unused = Array.from({ length: 60 }, (_, index) => row("skills", `idle-${index}`, 0, 0, 100 - index));
  const [skills] = summarise([use([...used, ...unused])], asIs)!.groups;
  expect(skills!.items).toHaveLength(50);
  expect(skills!.items.filter(({ uses }) => uses === 0).map(({ name }) => name)).toEqual(unused.slice(0, 20).map(({ name }) => name));
  expect(skills!.idle).toEqual({ count: 60, tokens: unused.reduce((total, { loaded }) => total + loaded, 0) });
  const shown = skills!.items.reduce((total, { loaded, used }) => total + loaded + used, 0);
  expect(skills!.more).toEqual({ count: 60, tokens: skills!.tokens - shown });
});

test("the tools for commands are as busy as the commands and skills, and the unexplained part has no items", () => {
  const rows = [row("tools", "Commands, files and skills", 0, 0, 50), row("work", "ls", 1, 4), row("skills", "pre-push", 1, 2), row("unknown", "", 9)];
  const { groups } = summarise([use(rows)], asIs)!;
  expect(groups[0]).toMatchObject({ id: "tools", idle: null, items: [{ uses: 6 }] });
  expect(groups[1]).toMatchObject({ id: "unknown", tokens: 9, items: [], more: null, idle: null });
});

test("a chat that changed agent is one chat, and the rest ran outside BB", () => {
  const chats = new Map([["a", { id: "thr_1", title: "Launch" }], ["b", { id: "thr_1", title: "Launch" }]]);
  expect(byChat([session("a", 10), session("b", 20, { agent: "Claude", lastAt: 9, groups: { work: 20 } }), session("x", 3), session("y", 4), session("z", 0)], chats)).toEqual([
    { threadId: "thr_1", title: "Launch", agents: ["Codex", "Claude"], tokens: 30, steps: 2, lastAt: 9, groups: [{ id: "work", tokens: 20 }, { id: "talk", tokens: 10 }] },
    { threadId: null, title: "Outside BB", agents: ["Codex"], tokens: 7, steps: 2, lastAt: 1, groups: [{ id: "talk", tokens: 7 }] },
  ]);
});

type Answer = { left: number; size: number; use: MachineUse } | Error;
async function setup(answers: Record<string, (call: { input: any; count: number }) => Answer | Promise<Answer>>) {
  const now = Date.now();
  const calls: Array<{ hostId: string; input: any }> = [];
  const started = new Set<string>();
  const threads = [
    { id: "thr_1", title: "Launch", titleFallback: null, updatedAt: now, archivedAt: null },
    { id: "thr_2", title: null, titleFallback: "Old plan", updatedAt: now, archivedAt: now },
  ];
  const { bb, harness } = createFakePluginHost({
    pluginId: "cli-manager",
    appUrl: "https://bb.test",
    experimental_callHostRpc: async ({ hostId, input }) => {
      calls.push({ hostId, input });
      const answer = await answers[hostId]!({ input, count: calls.filter((call) => call.hostId === hostId).length });
      if (answer instanceof Error) throw answer;
      return answer;
    },
    sdk: {
      hosts: {
        list: async () => [
          makeHostResponse({ id: "host_1", name: "Desk", status: "connected", lastSeenAt: now }),
          ...(answers.host_2 ? [makeHostResponse({ id: "host_2", name: "Laptop", status: "connected", lastSeenAt: now })] : []),
          makeHostResponse({ id: "host_3", name: "Away", status: "disconnected", lastSeenAt: now }),
          makeHostResponse({ id: "host_4", name: "Long gone", status: "disconnected", lastSeenAt: 1 }),
          makeHostResponse({ id: "host_5", name: "Sandbox", kind: "cloud", status: "disconnected", lastSeenAt: now }),
        ],
      },
      threads: {
        list: async ({ archived }: { archived?: boolean }) => threads.filter(({ archivedAt }) => (archivedAt !== null) === archived),
        events: { list: async ({ threadId, limit }: { threadId: string; limit: number }) => limit > 100 ? Promise.reject(new Error("limit cannot exceed 100")) : (threadId === "thr_1" ? [{ data: { providerThreadId: "cx-1" } }, { data: { providerThreadId: "cx-1" } }] : threadId === "thr_2" || started.has(threadId) ? [{ data: { providerThreadId: "cx-2" } }] : []) },
      },
      plugins: { callRpc: async () => ({ connections: [{ id: "c", slug: "acme_work", name: "Composio · Work", url: "https://x.test", enabled: true, homeProjectId: null, headerNames: [], projects: [] }], projects: [] }) },
    } as never,
  });
  closers.push(() => harness.lifecycle.dispose());
  await createPlugin([], () => ({ command: "false" }) as never)(bb);
  return {
    calls,
    started,
    threads,
    harness,
    all: (days = 7) => harness.behavior.callRpc("tokenUse", { days }) as Promise<TokenUse>,
    chat: (threadId: string) => harness.behavior.callRpc("chatTokenUse", { threadId }) as Promise<{ reading: TokenUse["reading"]; use: UseSummary | null }>,
  };
}

test("the page fills up while the machines are read, and names chats, connectors and machines", async () => {
  let finish = () => {};
  const rest = new Promise<void>((resolve) => (finish = resolve));
  const rows = [row("apps", "acme_work", 60, 3), row("apps", "cli:gone", 20, 1), row("apps", "codex_apps", 10, 1)];
  const world = await setup({
    host_1: async ({ count }) => {
      if (count === 1) return { left: 75_000_000, size: 100_000_000, use: use([row("talk", "Replies", 5)]) };
      await rest;
      return { left: 900, size: 100_000_000, use: use(rows, [session("cx-1", 60), session("cx-2", 20), session("elsewhere", 10)]) };
    },
    host_2: () => new Error("The worker stopped."),
  });
  const early = await world.all();
  expect(early.reading).toEqual({ done: false, part: 0.25 });
  expect(early.total!.tokens).toBe(5);
  finish();
  await vi.waitFor(async () => expect((await world.all()).reading).toEqual({ done: true, part: 1 }));
  const { total, chats, moreChats, problems } = await world.all();
  expect(total!.groups[0]!.items.map(({ name }) => name)).toEqual(["Composio · Work", "CLI Manager · gone", "Codex’s own connectors"]);
  expect(chats.map(({ threadId, title, tokens }) => [threadId, title, tokens])).toEqual([["thr_1", "Launch", 60], ["thr_2", "Old plan", 20], [null, "Outside BB", 10]]);
  expect(moreChats).toBeNull();
  expect(problems).toEqual([{ machine: "Laptop", text: "The worker stopped." }, { machine: "Away", text: "It isn’t connected." }]);
  expect(world.calls.filter(({ hostId }) => hostId === "host_1")).toHaveLength(2); // asking again soon doesn't read again
});

test("one chat reads only its own records, and a chat without any reads nothing", async () => {
  const world = await setup({ host_1: () => ({ left: 0, size: 10, use: use([row("work", "ls", 7, 1)]) }) });
  expect(await world.chat("thr_1")).toMatchObject({ reading: { done: true, part: 1 }, use: { tokens: 7 } });
  expect(world.calls).toEqual([{ hostId: "host_1", input: { days: 30, sessions: ["cx-1"], ms: expect.any(Number), apps: {} } }]);
  expect(await world.chat("thr_none")).toEqual({ reading: { done: true, part: 1 }, use: null });
  expect(world.calls).toHaveLength(1);
});

test("a chat's later reads only ask the machine that has its records, and look everywhere now and then", async () => {
  const has = (tokens: number) => () => ({ left: 0, size: 10, use: use(tokens ? [row("work", "ls", tokens, 1)] : []) });
  const world = await setup({ host_1: has(0), host_2: has(7) });
  const start = Date.now();
  const asked = async (minutes: number) => {
    vi.spyOn(Date, "now").mockReturnValue(start + minutes * 60_000);
    world.calls.length = 0;
    await world.chat("thr_1");
    await vi.waitFor(() => expect(world.calls.at(-1)?.hostId).toBe("host_2"));
    await new Promise((resolve) => setTimeout(resolve, 50)); // it notes the time when it is done
    return world.calls.map(({ hostId }) => hostId);
  };
  try {
    expect(await asked(0)).toEqual(["host_1", "host_2"]);
    expect(await asked(2)).toEqual(["host_2"]);
    expect(await asked(13)).toEqual(["host_1", "host_2"]);
  } finally {
    vi.restoreAllMocks();
  }
});

test("a chat that has only just begun is found as soon as its agent has an id", async () => {
  const world = await setup({ host_1: () => ({ left: 0, size: 10, use: use([row("talk", "Replies", 5)]) }) });
  expect((await world.chat("thr_new")).use).toBeNull();
  world.started.add("thr_new");
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
  try {
    await vi.waitFor(async () => expect((await world.chat("thr_new")).use?.tokens).toBe(5));
  } finally {
    vi.restoreAllMocks();
  }
});

test("a machine that never gets further isn't asked forever", async () => {
  const world = await setup({ host_1: () => ({ left: 50_000_000, size: 60_000_000, use: use([row("talk", "Replies", 5)]) }) });
  await vi.waitFor(async () => expect((await world.all(30)).reading.done).toBe(true));
  expect(world.calls).toHaveLength(2);
  expect((await world.all(30)).problems).toContainEqual({ machine: "Desk", text: "Some of its records can’t be read." });
});

test("reading a week keeps the names of chats that are only in the month", async () => {
  const world = await setup({ host_1: () => ({ left: 0, size: 10, use: use([row("talk", "Replies", 9)], [session("cx-1", 5), session("cx-2", 4)]) }) });
  world.threads[1]!.updatedAt -= 20 * 24 * 60 * 60_000;
  const titles = async () => (await world.all(30)).chats.map(({ title }) => title);
  await vi.waitFor(async () => expect(await titles()).toEqual(["Launch", "Old plan"]));
  await vi.waitFor(async () => expect((await world.all(7)).reading.done).toBe(true));
  expect(await titles()).toEqual(["Launch", "Old plan"]);
});

test("watching a report reads it, and stops when nobody looks", async () => {
  const world = await setup({ host_1: () => ({ left: 0, size: 10, use: use([row("talk", "Replies", 5)]) }) });
  const stop = world.harness.behavior.experimental_watchRpc("tokenUse", { input: { days: 7 } });
  await vi.waitFor(() => expect(world.calls).toHaveLength(1), { timeout: 5_000 });
  expect((await world.all()).total!.tokens).toBe(5);
  stop();
  expect(world.calls).toHaveLength(1);
});
