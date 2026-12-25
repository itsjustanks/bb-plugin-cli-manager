// Splits what a model read at each step over the texts that were in the chat at that moment.
//
// The records give the exact size of every request, but not of its parts. So the parts that joined since the last
// request share exactly the size it grew by, in proportion to their length. What no known part explains is "unknown".
import { createHash } from "node:crypto";
import type { Group } from "./contract";

/** One text in a chat: a group and a name, such as "skills" and "pre-push". */
export type Key = `${Group}\t${string}`;
export const key = (group: Group, name: string): Key => `${group}\t${name}`;
export const UNKNOWN = key("unknown", "");

/** A long list the agent carries at every step, such as all skills with their descriptions: each entry with its length. */
export type Entries = Array<[Key, number]>;
/** Points to a list: where it sits, then what is in it. A new list replaces the one in the same place. */
type ListKey = `list\t${string}\t${string}`;
const isList = (name: string): name is ListKey => name.startsWith("list\t");

export interface Day {
  tokens: number;
  cached: number;
  steps: number;
  /** For each text, the tokens models read of it, and how often it was used. */
  parts: Record<string, [tokens: number, uses: number]>;
}
export interface Ledger {
  /** Tokens of everything that is in the chat now. */
  live: Record<string, number>;
  /** Guessed tokens of what joined since the last request. */
  fresh: Record<string, number>;
  days: Record<string, Day>;
  lastAt: number;
}

/** How far a guess may be off before the rest is called unknown. */
const LEAST = 0.5;
const MOST = 1.6;

const sum = (sizes: Record<string, number>) => Object.values(sizes).reduce((total, size) => total + size, 0);
export const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);

export function createLedger(): Ledger {
  return { live: {}, fresh: {}, days: {}, lastAt: 0 };
}

export function add(ledger: Ledger, name: Key, tokens: number): void {
  if (tokens > 0) ledger.fresh[name] = (ledger.fresh[name] ?? 0) + tokens;
}

/** Puts a list in its place in the chat. `keep` stores its entries for the report. */
export function place(ledger: Ledger, where: string, entries: Entries, perToken: number, keep: (id: string, entries: Entries) => void): void {
  const length = entries.reduce((total, [, size]) => total + size, 0);
  if (length === 0) return;
  const id = createHash("sha256").update(JSON.stringify(entries)).digest("hex").slice(0, 24);
  const name: ListKey = `list\t${where}\t${id}`;
  if (name in ledger.live || name in ledger.fresh) return;
  for (const sizes of [ledger.live, ledger.fresh]) for (const old of Object.keys(sizes)) if (old.startsWith(`list\t${where}\t`)) delete sizes[old];
  keep(id, entries);
  ledger.fresh[name] = length / perToken;
}

/** The chat was summarised: only the lists in these places stay. */
export function clear(ledger: Ledger, places: string[]): void {
  const stays = (name: string) => isList(name) && places.includes(name.split("\t")[1]!);
  ledger.live = Object.fromEntries(Object.entries(ledger.live).filter(([name]) => stays(name)));
  ledger.fresh = Object.fromEntries(Object.entries(ledger.fresh).filter(([name]) => stays(name)));
}

function dayAt(ledger: Ledger, at: number): Day {
  ledger.lastAt = Math.max(ledger.lastAt, at);
  return (ledger.days[dayOf(at)] ??= { tokens: 0, cached: 0, steps: 0, parts: {} });
}

export function countUse(ledger: Ledger, name: Key, at: number): void {
  (dayAt(ledger, at).parts[name] ??= [0, 0])[1] += 1;
}

/** Makes the parts add up to `size`, the real size of a request. */
function settle({ live, fresh }: Ledger, size: number): void {
  const guess = sum(fresh);
  let total = sum(live);
  const factor = guess > 0 ? Math.min(MOST, Math.max(LEAST, (size - total) / guess)) : 0;
  for (const [name, tokens] of Object.entries(fresh)) live[name] = (live[name] ?? 0) + tokens * factor;
  total += guess * factor;
  if (total < size) live[UNKNOWN] = (live[UNKNOWN] ?? 0) + size - total;
  if (total <= size) return;
  const spare = Math.min(live[UNKNOWN] ?? 0, total - size);
  if (spare > 0) live[UNKNOWN]! -= spare;
  const shrink = size / (total - spare);
  if (shrink < 1) for (const name of Object.keys(live)) live[name]! *= shrink;
}

/** One request to a model, with the size and the cached part the provider reported. */
export function request(ledger: Ledger, at: number, size: number, cached: number): void {
  if (size <= 0) return;
  settle(ledger, size);
  ledger.fresh = {};
  const day = dayAt(ledger, at);
  day.tokens += size;
  day.cached += Math.min(cached, size);
  day.steps += 1;
  for (const [name, tokens] of Object.entries(ledger.live)) (day.parts[name] ??= [0, 0])[0] += tokens;
}
