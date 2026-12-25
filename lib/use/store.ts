// Reads the agents' records on one machine, a slice at a time, and remembers how far it got.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { open, readdir, stat, type FileHandle } from "node:fs/promises";
import { basename, join, sep } from "node:path";
import { claude } from "./claude";
import { codex } from "./codex";
import type { MachineUse, SessionUse, UseRow } from "./contract";
import { createLedger, dayOf, key, UNKNOWN, type Entries, type Ledger } from "./ledger";
import type { Log, ReadWith } from "./log";

/** Change this when the counting changes, so everything is read again. */
const VERSION = "1";
const DAY = 24 * 60 * 60_000;
const KEPT_DAYS = 31;
const CHUNK = 4 * 1024 * 1024;
/** A record's kind stands near its start. */
const START = 420;
/** A record longer than this is a file someone pasted. It counts as unknown. */
const LONGEST = 64 * 1024 * 1024;
const MARK = 256;
const REVIEW = key("tools", "Codex's check of risky commands");

/** Plenty for a number of tokens. */
const tenth = (size: number) => Math.round(size * 10) / 10;

interface Saved {
  /** Read up to here. */
  offset: number;
  /** A fingerprint of what stood just before that, to notice a file that was written anew. */
  mark: string;
  log: Log;
}
interface Found {
  path: string;
  agent: Log["agent"];
  size: number;
  changedAt: number;
}
interface Known extends Found {
  session: string;
  review: boolean;
}

async function recordsIn(folder: string, agent: Log["agent"], since: number): Promise<Found[]> {
  const names = await readdir(folder, { recursive: true }).catch(() => []);
  const found: Found[] = [];
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    const path = join(folder, name);
    const info = await stat(path).catch(() => null);
    if (info?.isFile() && info.mtimeMs >= since) found.push({ path, agent, size: info.size, changedAt: info.mtimeMs });
  }
  return found;
}

/** Which chat a record file belongs to. Codex says so in its first line, Claude in the file's place. */
async function ownerOf({ path, agent }: Found): Promise<{ session: string; review: boolean }> {
  if (agent === "Claude") {
    const parts = path.split(sep);
    const helpers = parts.lastIndexOf("subagents");
    return { session: helpers > 0 ? parts[helpers - 1]! : basename(path, ".jsonl"), review: false };
  }
  const file = await open(path);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(8_192), 0, 8_192, 0);
    const start = buffer.toString("utf8", 0, bytesRead);
    const value = (name: string) => new RegExp(`"${name}":"([^"]+)"`).exec(start)?.[1];
    return { session: value("session_id") ?? value("id") ?? basename(path, ".jsonl").slice(-36), review: value("thread_source") === "guardian_review" };
  } finally {
    await file.close();
  }
}

export function createRecords(folders: { claude: string; codex: string; saved: string }) {
  const home = join(folders.saved, `token-use-${VERSION}`);
  const lists = new Map<string, Entries>();
  const saved = new Map<string, Saved | null>();
  const owners = new Map<string, { session: string; review: boolean }>();
  let waiting: Promise<unknown> = Promise.resolve();

  const fileFor = (path: string) => join(home, "files", `${createHash("sha256").update(path).digest("hex").slice(0, 32)}.json`);
  const listFile = (id: string) => join(home, "lists", `${id}.json`);
  const readJson = <T>(path: string): T | null => {
    try {
      return JSON.parse(readFileSync(path, "utf8")) as T;
    } catch {
      return null; // never written, or cut off halfway: it is read again
    }
  };
  function write(path: string, value: unknown): void {
    mkdirSync(join(path, ".."), { recursive: true, mode: 0o700 });
    writeFileSync(`${path}.new`, JSON.stringify(value, (_, item: unknown) => (typeof item === "number" ? tenth(item) : item)), { mode: 0o600 });
    renameSync(`${path}.new`, path);
  }
  function entriesOf(id: string): Entries {
    let entries = lists.get(id);
    if (!entries) lists.set(id, (entries = readJson<Entries>(listFile(id)) ?? []));
    return entries;
  }
  function keep(id: string, entries: Entries): void {
    if (lists.has(id)) return;
    lists.set(id, entries);
    write(listFile(id), entries);
  }
  function savedFor(path: string): Saved | null {
    let state = saved.get(path);
    if (state === undefined) saved.set(path, (state = readJson<Saved>(fileFor(path))));
    return state;
  }

  async function find(since: number, sessions: string[] | null): Promise<Known[]> {
    const found = [...(await recordsIn(folders.claude, "Claude", since)), ...(await recordsIn(folders.codex, "Codex", since))];
    const wanted = sessions && new Set(sessions);
    const known: Known[] = [];
    for (const file of found) {
      let owner = owners.get(file.path);
      if (!owner) {
        owner = await ownerOf(file).catch(() => null) ?? undefined;
        if (!owner) continue;
        owners.set(file.path, owner);
      }
      if (!wanted || wanted.has(owner.session)) known.push({ ...file, ...owner });
    }
    return known.sort((a, b) => b.changedAt - a.changedAt);
  }

  async function markAt(handle: FileHandle, offset: number): Promise<string> {
    const length = Math.min(MARK, offset);
    const { buffer } = await handle.read(Buffer.alloc(length), 0, length, offset - length);
    return length === 0 ? "" : createHash("sha256").update(buffer).digest("hex").slice(0, 16);
  }

  /** Reads on in one file until its end or `until`. Only whole lines count; the rest waits for the next time. */
  async function readOn(file: Known, until: number, apps: ReadWith["apps"]): Promise<void> {
    const reader = file.agent === "Claude" ? claude : codex;
    let state = savedFor(file.path);
    const handle = await open(file.path);
    try {
      if (!state || state.offset > file.size || state.mark !== (await markAt(handle, state.offset))) {
        const { agent, session, review } = file;
        state = { offset: 0, mark: "", log: { agent, session, review, ledger: createLedger(), calls: {}, inside: [], said: 0, answer: null } };
        saved.set(file.path, state);
      }
      const { log } = state;
      let rest: Buffer[] = [];
      let held = 0;
      let at = state.offset;
      let skipping = false;
      while (at < file.size && Date.now() < until) {
        const { buffer, bytesRead } = await handle.read(Buffer.allocUnsafe(Math.min(CHUNK, file.size - at)), 0, Math.min(CHUNK, file.size - at), at);
        if (bytesRead === 0) break;
        at += bytesRead;
        let from = 0;
        for (let end = buffer.indexOf(10, from); end >= 0 && end < bytesRead; end = buffer.indexOf(10, from)) {
          const tail = buffer.subarray(from, end);
          const line = held > 0 ? Buffer.concat([...rest, tail]) : tail;
          rest = [];
          held = 0;
          from = end + 1;
          state.offset = at - bytesRead + from;
          if (!skipping && line.length > 1 && reader.matters(line.toString("latin1", 0, START))) readLine(line, log, { apps, keep });
          skipping = false;
        }
        rest.push(buffer.subarray(from, bytesRead));
        held += bytesRead - from;
        if (held > LONGEST) {
          rest = [];
          skipping = true;
          held = 0;
          state.offset = at;
        }
      }
      state.mark = await markAt(handle, state.offset);
    } finally {
      await handle.close();
    }
    const { days } = state.log.ledger;
    const oldest = dayOf(Date.now() - KEPT_DAYS * DAY);
    for (const day of Object.keys(days)) if (day < oldest) delete days[day];
    write(fileFor(file.path), state);
  }

  function readLine(line: Buffer, log: Log, using: ReadWith): void {
    try {
      const record: unknown = JSON.parse(line.toString("utf8"));
      if (record && typeof record === "object") (log.agent === "Claude" ? claude : codex).read(log, record, using);
    } catch {
      // Cut off when the agent was killed, or a shape it never had before. One such line shouldn't stop the rest.
    }
  }

  function report(files: Known[], days: number): MachineUse {
    const first = dayOf(Date.now() - (days - 1) * DAY);
    const rows = new Map<string, UseRow>();
    const sessions = new Map<string, SessionUse>();
    const use: MachineUse = { tokens: 0, cached: 0, steps: 0, rows: [], sessions: [] };
    for (const { path, session, agent, review } of files) {
      const ledger: Ledger | undefined = savedFor(path)?.log.ledger;
      if (!ledger) continue;
      for (const [date, day] of Object.entries(ledger.days)) {
        if (date < first || day.steps + Object.keys(day.parts).length === 0) continue;
        let chat = sessions.get(session);
        if (!chat) sessions.set(session, (chat = { id: session, agent, tokens: 0, steps: 0, lastAt: 0, groups: {} }));
        chat.lastAt = Math.max(chat.lastAt, ledger.lastAt);
        for (const total of [use, chat]) {
          total.tokens += day.tokens;
          total.steps += day.steps;
        }
        use.cached += day.cached;
        const count = (name: string, tokens: number, uses: number, listed: boolean) => {
          const [group, label] = split(name);
          let row = rows.get(name);
          if (!row) rows.set(name, (row = { group, name: label, uses: 0, loaded: 0, used: 0 }));
          row.uses += uses;
          row[listed ? "loaded" : "used"] += tokens;
          chat.groups[group] = (chat.groups[group] ?? 0) + tokens;
        };
        if (review) {
          count(REVIEW, day.tokens, day.steps, false);
          continue;
        }
        for (const [name, [tokens, uses]] of Object.entries(day.parts)) {
          if (!name.startsWith("list\t")) {
            count(name, tokens, uses, false);
            continue;
          }
          const entries = entriesOf(name.split("\t")[2]!);
          const length = entries.reduce((total, [, size]) => total + size, 0);
          if (length === 0) count(UNKNOWN, tokens, 0, false); // the list itself is gone
          for (const [entry, size] of entries) count(entry, (tokens * size) / length, 0, !entry.startsWith("setup\t"));
        }
      }
    }
    const round = <T extends Record<string, unknown>>(value: T): T =>
      Object.fromEntries(Object.entries(value).map(([name, item]) => [name, typeof item === "number" ? tenth(item) : item])) as T;
    use.rows = [...rows.values()].map(round);
    use.sessions = [...sessions.values()].map((chat) => round({ ...chat, groups: round(chat.groups) }));
    return round(use);
  }

  let tidiedAt = 0;
  /** Drops what was saved by an older version, and for records that weren't touched for as long as days are kept. */
  function tidy(): void {
    if (Date.now() - tidiedAt < DAY) return;
    tidiedAt = Date.now();
    for (const known of [saved, owners, lists]) known.clear();
    const namesIn = (folder: string) => (existsSync(folder) ? readdirSync(folder) : []);
    for (const name of namesIn(folders.saved)) if (/^token-use-/.test(name) && join(folders.saved, name) !== home) rmSync(join(folders.saved, name), { recursive: true, force: true });
    // A chat can go on for long with a list it got at its start.
    for (const [folder, days] of [["files", KEPT_DAYS], ["lists", 4 * KEPT_DAYS]] as const) {
      for (const name of namesIn(join(home, folder))) {
        const path = join(home, folder, name);
        if (statSync(path).mtimeMs < Date.now() - days * DAY) rmSync(path, { force: true });
      }
    }
  }

  async function read(input: { days: number; sessions: string[] | null; ms: number; apps: Record<string, string> }, signal: AbortSignal) {
    const until = Date.now() + input.ms;
    tidy();
    const files = await find(Date.now() - input.days * DAY, input.sessions);
    const leftIn = ({ path, size }: Known) => {
      const offset = savedFor(path)?.offset ?? 0;
      return offset > size ? size : size - offset;
    };
    for (const file of files) {
      if (Date.now() >= until || signal.aborted) break;
      if (leftIn(file) === 0) continue;
      await readOn(file, until, input.apps).catch((error: unknown) => console.warn(`could not read one of ${file.agent}'s records: ${(error as { code?: string }).code ?? "unknown reason"}`));
    }
    const sum = (sizes: number[]) => sizes.reduce((total, size) => total + size, 0);
    return { left: sum(files.map(leftIn)), size: sum(files.map(({ size }) => size)), use: report(files, input.days) };
  }

  return {
    /** One at a time: two readers on one file would count it twice. */
    read(...input: Parameters<typeof read>): ReturnType<typeof read> {
      const result = waiting.then(() => read(...input));
      waiting = result.catch(() => {});
      return result;
    },
  };
}

function split(name: string): [UseRow["group"], string] {
  const at = name.indexOf("\t");
  return [name.slice(0, at) as UseRow["group"], name.slice(at + 1)];
}
