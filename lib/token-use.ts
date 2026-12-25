// Adds up what every machine's agents read, and sorts it by skill, connector, chat and so on.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { ChatUse, TokenUse, UseGroup, UseSummary } from "./contract";
import { messageOf } from "./text";
import { GROUPS, recordsContract, type MachineUse, type SessionUse, type UseRow } from "./use/contract";
import { BASICS } from "./use/names";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CHAT_DAYS = 30;
/** What is known shows after the first, short read. The next ones take longer, which costs less in total. */
const FIRST_READ = 1_500;
const NEXT_READ = 4_000;
const ANSWER_WITHIN = 45_000;
/** How long a page waits for the first figures before it shows that they are still coming. */
const PATIENCE = 4_000;
const FRESH = MINUTE;
const REFRESH = 2 * MINUTE;
/** An open chat shows its count under the message box, so that one keeps up with the agent. */
const CHAT_REFRESH = MINUTE / 3;
/** How often a chat's records are looked for on the machines that had none. */
const LOOK_AGAIN = 10 * MINUTE;
const SETTLE = 1_000;
/** A chat that is busy writes on while it is read, so there is always a little left. */
const NEARLY_DONE = 2_000_000;
const MAX_ITEMS = 30;
const MAX_UNUSED = 20;
const MAX_CHATS = 30;
const MAX_REPORTS = 40;
const PAGE = 200;
/** BB hands out no more at once. A chat has one for each time it started an agent. */
const MAX_EVENTS = 100;

interface Machine {
  name: string;
  left: number;
  size: number;
  use: MachineUse | null;
  problem: string | null;
}
interface Report {
  days: number;
  threadId: string | null;
  machines: Map<string, Machine>;
  /** Everything was read once, so a small catch-up later doesn't count as reading. */
  done: boolean;
  readAt: number;
  /** When all machines were last asked. */
  askedAllAt: number;
  running: Promise<void> | null;
}
interface Chat {
  id: string;
  title: string;
}

const pause = (ms: number, stopped: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    stopped.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(timer);
      stopped.removeEventListener("abort", done);
      resolve();
    }
  });
const sum = (numbers: number[]) => numbers.reduce((total, value) => total + value, 0);
const total = ({ loaded, used }: { loaded: number; used: number }) => loaded + used;
const [, BASICS_NAME] = BASICS.split("\t");

/** Names of connectors and apps, as the user knows them. */
export type NameOf = (row: Pick<UseRow, "group" | "name">) => string;

export function summarise(uses: MachineUse[], nameOf: NameOf): UseSummary | null {
  const tokens = sum(uses.map((use) => use.tokens));
  if (tokens === 0) return null;
  // An agent runs commands and loads skills with tools of its own, which count under what was run.
  const basicUses = sum(uses.flatMap((use) => use.rows).filter(({ group }) => group === "work" || group === "skills").map((row) => row.uses));
  const groups = GROUPS.map((id): UseGroup => {
    const rows = new Map<string, UseRow>();
    for (const row of uses.flatMap((use) => use.rows)) {
      if (row.group !== id) continue;
      const name = nameOf(row);
      const known = rows.get(name);
      if (!known) rows.set(name, { ...row, name, uses: name === BASICS_NAME ? basicUses : row.uses });
      else for (const count of ["uses", "loaded", "used"] as const) known[count] += row[count];
    }
    const all = [...rows.values()].sort((a, b) => total(b) - total(a));
    const unused = all.filter(({ uses, loaded }) => uses === 0 && loaded > 0);
    const shown = id === "unknown" ? [] : [...new Set([...all.slice(0, MAX_ITEMS), ...unused.slice(0, MAX_UNUSED)])].filter((row) => total(row) >= 1);
    const rest = all.filter((row) => !shown.includes(row));
    return {
      id,
      tokens: Math.round(sum(all.map(total))),
      items: shown.map(({ name, uses, loaded, used }) => ({ name, uses, loaded: Math.round(loaded), used: Math.round(used) })),
      more: id === "unknown" || rest.length === 0 ? null : { count: rest.length, tokens: Math.round(sum(rest.map(total))) },
      idle: unused.length === 0 ? null : { count: unused.length, tokens: Math.round(sum(unused.map(({ loaded }) => loaded))) },
    };
  });
  return {
    tokens,
    cached: sum(uses.map((use) => use.cached)),
    steps: sum(uses.map((use) => use.steps)),
    groups: groups.filter((group) => group.tokens > 0).sort((a, b) => b.tokens - a.tokens),
  };
}

export function byChat(sessions: SessionUse[], chats: Map<string, Chat>): ChatUse[] {
  const found = new Map<string | null, { use: Omit<ChatUse, "groups">; groups: Map<UseGroup["id"], number> }>();
  for (const { id, agent, tokens, steps, lastAt, groups } of sessions) {
    if (tokens === 0) continue;
    const chat = chats.get(id);
    let entry = found.get(chat?.id ?? null);
    if (!entry) {
      entry = { use: { threadId: chat?.id ?? null, title: chat?.title ?? "Outside BB", agents: [], tokens: 0, steps: 0, lastAt: 0 }, groups: new Map() };
      found.set(chat?.id ?? null, entry);
    }
    const { use } = entry;
    if (!use.agents.includes(agent)) use.agents.push(agent);
    use.tokens += tokens;
    use.steps += steps;
    use.lastAt = Math.max(use.lastAt, lastAt);
    for (const group of GROUPS) entry.groups.set(group, (entry.groups.get(group) ?? 0) + (groups[group] ?? 0));
  }
  return [...found.values()]
    .map(({ use, groups }) => ({ ...use, groups: [...groups].map(([id, tokens]) => ({ id, tokens: Math.round(tokens) })).filter(({ tokens }) => tokens > 0).sort((a, b) => b.tokens - a.tokens) }))
    .sort((a, b) => b.tokens - a.tokens);
}

export function createTokenUse(
  bb: BbPluginApi,
  options: { scripts: () => Record<string, string>; names: () => Promise<NameOf>; onChange: () => void; signal: AbortSignal },
) {
  const { signal } = options;
  const machines = bb.hosts.experimental_client({ contract: recordsContract });
  const reports = new Map<string, Report>();

  // ---- which chat a record belongs to --------------------------------------

  /** The agents' own ids for each chat. A chat gets a new one when it changes agent, so they are looked up again now and then. */
  const agentIds = new Map<string, { ids: string[]; updatedAt: number; at: number }>();
  async function agentIdsOf(threadId: string, updatedAt = Date.now()): Promise<string[]> {
    const known = agentIds.get(threadId);
    // A chat that just began has none yet, and gets one within seconds.
    if (known && (known.updatedAt >= updatedAt || (known.ids.length > 0 && Date.now() - known.at < 10 * MINUTE))) return known.ids;
    const events = await bb.sdk.threads.events.list({ threadId, types: ["thread/identity"], order: "desc", limit: MAX_EVENTS });
    const ids = [...new Set(events.map(({ data }) => (data as { providerThreadId?: unknown }).providerThreadId).filter((id) => typeof id === "string"))];
    agentIds.set(threadId, { ids, updatedAt, at: Date.now() });
    return ids;
  }

  const chats = new Map<string, Chat>();
  async function findChats(since: number): Promise<void> {
    const threads: Array<Awaited<ReturnType<typeof bb.sdk.threads.list>>[number]> = [];
    for (const archived of [false, true]) {
      for (let offset = 0; ; offset += PAGE) {
        const page = await bb.sdk.threads.list({ limit: PAGE, offset, archived, includeHidden: true, signal });
        threads.push(...page.filter(({ updatedAt }) => updatedAt >= since));
        if (page.length < PAGE) break;
      }
    }
    let problem: unknown;
    const work = async () => {
      for (let thread = threads.pop(); thread; thread = threads.pop()) {
        const chat = { id: thread.id, title: thread.title ?? thread.titleFallback ?? "Untitled chat" };
        for (const id of await agentIdsOf(thread.id, thread.updatedAt).catch((error: unknown) => ((problem = error), []))) chats.set(id, chat);
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    if (problem) throw problem;
  }

  // ---- reading -------------------------------------------------------------

  async function readMachine(report: Report, machine: Machine, hostId: string, sessions: string[] | null): Promise<void> {
    let before = Number.POSITIVE_INFINITY;
    for (let ms = FIRST_READ; !signal.aborted; ms = NEXT_READ) {
      const answer = await machines.call("read", { days: report.days, sessions, ms, apps: options.scripts() }, { hostId, timeoutMs: ANSWER_WITHIN, signal });
      Object.assign(machine, answer, { problem: null });
      if (answer.left <= NEARLY_DONE) return;
      if (answer.left >= before) {
        machine.problem = "Some of its records can’t be read.";
        return;
      }
      before = answer.left;
      options.onChange();
    }
  }

  async function read(report: Report): Promise<void> {
    const since = Date.now() - report.days * DAY;
    const sessions = report.threadId ? await agentIdsOf(report.threadId) : null;
    if (sessions?.length === 0) return;
    const hosts = (await bb.sdk.hosts.list()).filter(({ status, kind, lastSeenAt }) => status === "connected" || (kind !== "cloud" && (lastSeenAt ?? 0) >= since));
    for (const id of report.machines.keys()) if (!hosts.some((host) => host.id === id)) report.machines.delete(id);
    const hasSome = sessions !== null && [...report.machines.values()].some(({ use }) => use?.tokens);
    const askAll = !hasSome || Date.now() - report.askedAllAt > LOOK_AGAIN;
    if (askAll) report.askedAllAt = Date.now();
    const looking = sessions ? null : findChats(since).then(options.onChange, (error: unknown) => bb.log.warn(`could not match chats: ${messageOf(error)}`));
    await Promise.all(
      hosts.map(async ({ id, name, kind, status }) => {
        let machine = report.machines.get(id);
        if (!machine) report.machines.set(id, (machine = { name, left: 0, size: 0, use: null, problem: null }));
        if (!askAll && machine.use?.tokens === 0) return;
        if (status !== "connected") {
          machine.problem = "It isn’t connected.";
          return;
        }
        await readMachine(report, machine, id, sessions).catch((error: unknown) => {
          bb.log.warn(`could not read the records on ${name}: ${messageOf(error)}`);
          if (kind !== "cloud") machine.problem = messageOf(error).slice(0, 160);
        });
      }),
    );
    await looking;
  }

  function refresh(report: Report): Promise<void> {
    const figures = () => `${report.done} ${[...report.machines.values()].map(({ use, problem }) => `${use?.tokens} ${problem}`)}`;
    const before = figures();
    return (report.running ??= read(report)
      .then(() => void (report.done = true))
      .catch((error: unknown) => bb.log.warn(`could not add up token use: ${messageOf(error)}`))
      .finally(() => {
        report.running = null;
        report.readAt = Date.now();
        if (!signal.aborted && figures() !== before) options.onChange();
      }));
  }

  function reportFor(days: number, threadId: string | null): Report {
    const id = threadId ?? String(days);
    let report = reports.get(id);
    if (!report) {
      if (reports.size >= MAX_REPORTS) reports.delete(reports.keys().next().value!);
      reports.set(id, (report = { days, threadId, machines: new Map(), done: false, readAt: 0, askedAllAt: 0, running: null }));
    }
    return report;
  }

  /** The report as far as it is known. The first time, it waits a moment for something to show. */
  async function known(report: Report) {
    if (Date.now() - report.readAt > FRESH) void refresh(report);
    const until = Date.now() + PATIENCE;
    while (report.running && ![...report.machines.values()].some(({ use }) => use) && Date.now() < until) {
      await Promise.race([report.running, new Promise((resolve) => setTimeout(resolve, 100))]);
    }
    const read = [...report.machines.values()];
    const size = sum(read.map((machine) => machine.size));
    return {
      uses: read.map(({ use }) => use).filter((use) => use !== null),
      reading: { done: report.done, part: report.done ? 1 : size > 0 ? 1 - sum(read.map(({ left }) => left)) / size : 0 },
      problems: read.flatMap(({ name, problem }) => (problem ? [{ machine: name, text: problem }] : [])),
    };
  }

  return {
    forgetThread(threadId: string) {
      agentIds.delete(threadId);
      reports.delete(threadId);
      for (const [id, chat] of chats) if (chat.id === threadId) chats.delete(id);
    },
    async ofAll(days: number): Promise<TokenUse> {
      const { uses, reading, problems } = await known(reportFor(days, null));
      const found = byChat(uses.flatMap(({ sessions }) => sessions), chats);
      const rest = found.slice(MAX_CHATS);
      return {
        days,
        reading,
        total: summarise(uses, await options.names()),
        chats: found.slice(0, MAX_CHATS),
        moreChats: rest.length > 0 ? { count: rest.length, tokens: sum(rest.map(({ tokens }) => tokens)) } : null,
        problems,
      };
    },
    async ofChat(threadId: string) {
      const { uses, reading } = await known(reportFor(CHAT_DAYS, threadId));
      return { reading, use: summarise(uses, await options.names()) };
    },
    /** Keeps a report up to date while someone looks at it. */
    async watch(days: number | null, threadId: string | null, watching: AbortSignal): Promise<void> {
      const report = reportFor(days ?? CHAT_DAYS, threadId);
      const every = threadId ? CHAT_REFRESH : REFRESH;
      // Right after a restart BB resumes watching before it lets a plugin reach the machines.
      for (let wait = SETTLE; !watching.aborted; wait = every) {
        await pause(wait, watching);
        if (!watching.aborted && Date.now() - report.readAt > every / 2) await refresh(report);
      }
    },
  };
}
