import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { expect, test } from "vitest";
import { burstOf, causeOf, createChatHealth, spaceOf } from "../lib/chat-health";

const MINUTE = 60_000;

test("a burst is the most compactions within any 15 minutes", () => {
  expect(burstOf([])).toBe(0);
  // The gaps, in minutes, of the chat that prompted this.
  const gaps = [0, 0.6, 0.6, 6.3, 0.6, 0.7, 110.1, 17.7, 13.4, 834.4, 68.7, 7, 1515.3, 13.4];
  let now = 0;
  expect(burstOf(gaps.map((gap) => (now += gap * MINUTE)))).toBe(6);
  expect(burstOf([0, 15 * MINUTE, 30 * MINUTE])).toBe(1);
});

const usage = (loaded: number, setup: number, messages: number) => ({
  modelContextWindow: 200_000,
  snapshot: {
    autoCompactAtTokens: 167_000,
    contextWindowTokens: 200_000,
    categories: [
      { kind: "used", label: "System prompt", tokens: setup },
      { kind: "used", label: "MCP tools", tokens: loaded },
      { kind: "deferred", label: "MCP tools (deferred)", tokens: 35_000 },
      { kind: "deferred", label: "System tools (deferred)", tokens: 18_000 },
      { kind: "used", label: "Messages", tokens: messages },
      { kind: "reserved", label: "Autocompact buffer", tokens: 33_000 },
      { kind: "free", label: "Free space", tokens: 1_000 },
    ],
  },
});

test("parked MCP tools take no space, so they are never the cause", () => {
  const space = spaceOf(usage(0, 40_000, 100_000));
  expect(space).toEqual({ limit: 167_000, conversation: 100_000, mcp: 0, setup: 40_000, parked: 35_000 });
  expect(causeOf(space)).toBe("conversation");
});

test("loaded MCP tools and a heavy setup are each named", () => {
  expect(causeOf(spaceOf(usage(60_000, 40_000, 50_000)))).toBe("mcp");
  expect(causeOf(spaceOf(usage(0, 90_000, 50_000)))).toBe("setup");
  expect(causeOf(spaceOf({ modelContextWindow: 200_000 }))).toBe("unknown");
  expect(causeOf(spaceOf(usage(0, 20_000, 30_000)))).toBe("unknown"); // plenty of room, so the conversation isn't to blame
});

function world() {
  const now = Date.now();
  const compactions: Record<string, number[]> = {
    thr_bad: [now - 4 * MINUTE, now - 3 * MINUTE, now - 2 * MINUTE],
    thr_old: [0, 1, 2].map((minute) => now - 8 * 24 * 60 * MINUTE + minute * MINUTE),
    thr_fine: [now - 60 * MINUTE, now - 2 * MINUTE],
    thr_yesterday: [0, 1, 2, 3].map((minute) => now - 30 * 60 * MINUTE + minute * MINUTE),
  };
  const thread = (id: string) => ({ id, title: id === "thr_bad" ? null : id, titleFallback: "First words", updatedAt: now });
  let changes = 0;
  const { bb, harness } = createFakePluginHost({
    pluginId: "cli-manager",
    sdk: {
      threads: {
        list: async () => Object.keys(compactions).map(thread),
        get: async ({ threadId }: { threadId: string }) => thread(threadId),
        events: {
          list: async ({ threadId, types, beforeSeq }: { threadId: string; types: string[]; beforeSeq?: number }) =>
            types[0] === "thread/compacted"
              ? [...compactions[threadId]!].reverse().map((createdAt) => ({ createdAt }))
              : beforeSeq === undefined
                ? Array.from({ length: 100 }, (_, index) => ({ seq: 500 - index, data: { contextWindowUsage: { modelContextWindow: 200_000 } } }))
                : [
                    { seq: beforeSeq - 1, data: { contextWindowUsage: usage(0, 40_000, 100_000) } },
                    { seq: beforeSeq - 2, data: { contextWindowUsage: usage(90_000, 0, 0) } },
                  ],
        },
      } as never,
    },
  });
  return { health: createChatHealth(bb, () => (changes += 1)), compactions, harness, changes: () => changes };
}

test("only chats in trouble within the week are listed, worst first", async () => {
  const { health } = world();
  const { chats, chatsChecked } = await health.all();
  expect(chatsChecked).toBe(4);
  expect(chats.map(({ threadId, burst }) => [threadId, burst])).toEqual([
    ["thr_yesterday", 4],
    ["thr_bad", 3],
  ]);
  expect(chats[1]).toMatchObject({ title: "First words", compactions: 3, cause: "conversation" });
});

test("beside a chat, only trouble from the last few hours shows", async () => {
  const { health } = world();
  expect(await health.ofChat("thr_bad")).toMatchObject({ burst: 3 });
  expect(await health.ofChat("thr_yesterday")).toBeNull();
  expect(await health.ofChat("thr_fine")).toBeNull();
});
