import type { Entries, Key, Ledger } from "./ledger";

/** Where reading one record file stands. It is saved, so the next read goes on from there. */
export interface Log {
  agent: "Claude" | "Codex";
  /** The chat this belongs to: for a helper, the chat that started it. */
  session: string;
  /** Codex lets a second agent review commands before they run, in records of its own. */
  review: boolean;
  ledger: Ledger;
  /** What the calls that wait for their result were for. */
  calls: Record<string, { name: Key; size: number }>;
  /** What the script that is running did so far, with the sizes of what each part was given and gave back. */
  inside: Array<{ name: Key; given: number; back: number }>;
  /** Codex: tokens of a reply that the request it answers did not read yet. */
  said: number;
  /** Claude: the last answer: its id, the tokens it took, and how much of those is accounted for. */
  answer: { id: string; tokens: number; seen: number } | null;
}

export interface ReadWith {
  /** Apps in CLI Manager, by the name a script uses for them. */
  apps: Record<string, string>;
  keep: (id: string, entries: Entries) => void;
}

export interface Reader {
  /** Whether a record matters, judged by how it starts. Most don't, and reading them in full takes long. */
  matters(start: string): boolean;
  read(log: Log, record: unknown, using: ReadWith): void;
}

/** What an image counts for, in tokens. */
export const IMAGE = 1_300;

export const lengthOf = (value: unknown): number => (typeof value === "string" ? value.length : value == null ? 0 : JSON.stringify(value).length);
