import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { ChatHealth, Health } from "./contract";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAYS = 7;
/** Beside a chat, only trouble this recent shows. The page has the rest. */
const RECENT = 6 * HOUR;
const BURST_WINDOW = 15 * MINUTE;
/** Compacting this often within the window means the chat has no room to work. */
const THRASHING = 3;
const MAX_CHATS = 200;
const PAGE = 100;
const MAX_PAGES = 5;
const CACHE = MINUTE;

interface Category {
  kind: string;
  label: string;
  tokens: number;
}
interface Usage {
  modelContextWindow: number | null;
  snapshot?: { autoCompactAtTokens: number | null; contextWindowTokens: number; categories: Category[] } | undefined;
}

/** The most compactions within any 15 minutes. `times` run from old to new. */
export function burstOf(times: number[]): number {
  let most = 0;
  let first = 0;
  times.forEach((time, index) => {
    while (time - times[first]! >= BURST_WINDOW) first += 1;
    most = Math.max(most, index - first + 1);
  });
  return most;
}

/** What fills a chat, from the breakdown the agent reports. Null when it reports none. */
export function spaceOf(usage: Usage | undefined): ChatHealth["space"] {
  const snapshot = usage?.snapshot;
  if (!snapshot || snapshot.categories.length === 0) return null;
  const isMcp = ({ label }: Category) => /^MCP /.test(label);
  const sum = (test: (category: Category) => boolean) =>
    snapshot.categories.filter(test).reduce((total, { tokens }) => total + tokens, 0);
  const used = (test: (category: Category) => boolean) => sum((category) => category.kind === "used" && test(category));
  const isConversation = ({ label }: Category) => label === "Messages";
  return {
    limit: snapshot.autoCompactAtTokens ?? snapshot.contextWindowTokens,
    conversation: used(isConversation),
    mcp: used(isMcp),
    setup: used((category) => !isConversation(category) && !isMcp(category)),
    parked: sum((category) => category.kind === "deferred" && isMcp(category)),
  };
}

export function causeOf(space: ChatHealth["space"]): ChatHealth["cause"] {
  if (!space) return "unknown";
  if (space.mcp >= space.limit * 0.1) return "mcp";
  if (space.mcp + space.setup >= space.limit * 0.5) return "setup";
  // With room to spare in the reading, something else filled the chat since, such as one large file.
  return space.mcp + space.setup + space.conversation >= space.limit * 0.5 ? "conversation" : "unknown";
}

/** Finds chats that keep running out of room, from what BB already records. It reads no messages. */
export function createChatHealth(bb: BbPluginApi, onChange: () => void) {
  /** Most readings only have a total, so this looks back for the latest one with a breakdown. */
  async function lastSpace(threadId: string): Promise<ChatHealth["space"]> {
    let beforeSeq: number | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const readings = await bb.sdk.threads.events.list({
        threadId,
        types: ["thread/contextWindowUsage/updated"],
        order: "desc",
        limit: PAGE,
        ...(beforeSeq === undefined ? {} : { beforeSeq }),
      });
      for (const { data } of readings) {
        const space = spaceOf((data as { contextWindowUsage?: Usage }).contextWindowUsage);
        if (space) return space;
      }
      if (readings.length < PAGE) break;
      beforeSeq = readings.at(-1)!.seq;
    }
    return null;
  }

  async function check(threadId: string, title: string, since: number): Promise<ChatHealth | null> {
    const compacted = await bb.sdk.threads.events.list({ threadId, types: ["thread/compacted"], order: "desc", limit: PAGE });
    const times = compacted.map(({ createdAt }) => createdAt).filter((time) => time >= since).reverse();
    const burst = burstOf(times);
    if (burst < THRASHING) return null;
    const space = await lastSpace(threadId);
    return { threadId, title, compactions: times.length, burst, lastAt: times.at(-1)!, space, cause: causeOf(space) };
  }

  let cached: { at: number; health: Promise<Health> } | undefined;
  async function checkAll(): Promise<Health> {
    const since = Date.now() - DAYS * 24 * HOUR;
    const threads = (await bb.sdk.threads.list({ limit: MAX_CHATS, archived: false })).filter(({ updatedAt }) => updatedAt >= since);
    const found: ChatHealth[] = [];
    const waiting = [...threads];
    const work = async () => {
      for (let thread = waiting.shift(); thread; thread = waiting.shift()) {
        const health = await check(thread.id, thread.title ?? thread.titleFallback ?? "Untitled chat", since).catch(() => null);
        if (health) found.push(health);
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    found.sort((a, b) => b.burst - a.burst || b.lastAt - a.lastAt);
    return { days: DAYS, chatsChecked: threads.length, chats: found };
  }

  // Chats that were in trouble when last looked at, so the screens update when that changes.
  const inTrouble = new Set<string>();
  const ofChat = async (threadId: string): Promise<ChatHealth | null> => {
    const { title, titleFallback } = await bb.sdk.threads.get({ threadId });
    return await check(threadId, title ?? titleFallback ?? "Untitled chat", Date.now() - RECENT);
  };
  const recheck = ({ thread }: { thread: { id: string } }) =>
    ofChat(thread.id)
      .then((health) => {
        if (!health && !inTrouble.has(thread.id)) return;
        if (health) inTrouble.add(thread.id);
        else inTrouble.delete(thread.id);
        cached = undefined;
        onChange();
      })
      .catch(() => {});
  bb.events.on("thread.idle", (event) => void recheck(event));
  bb.events.on("thread.failed", (event) => void recheck(event));

  return {
    ofChat,
    all(): Promise<Health> {
      if (!cached || Date.now() - cached.at > CACHE) {
        const health = checkAll();
        cached = { at: Date.now(), health };
        health.catch(() => (cached = undefined));
      }
      return cached.health;
    },
  };
}
