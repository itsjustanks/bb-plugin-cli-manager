import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { PluginCliError } from "@get-bb/plugin-sdk";
import type { AppKey } from "./app-key";
import type { Before } from "./bb-mcp";
import { readJson, writePrivate } from "./files";

export interface AppAddress {
  id: string;
  name: string;
  url: string;
  /** Set on a converted app: the BB connection that holds its login, and how it was set before. */
  through?: { connection: string; slug: string; before: Before };
  /** Set on an app that uses a key instead of a sign-in. */
  key?: AppKey;
  /** When it was added, which tells it from an earlier app with the same name and address. */
  since?: number;
}

/** An app that ships with the plugin, with the lookups somebody has reviewed. */
export interface BuiltInApp extends AppAddress {
  lookups: ReadonlySet<string>;
  /** What it holds, in a few words, and a first request to try. */
  about?: string;
  example?: string;
}

/** What asks the user in an app: all but the lookups they allowed, only risky things, or nothing. From strict to loose. */
export const ACCESS = ["ask", "risky", "full"] as const;
export type Access = (typeof ACCESS)[number];

/** What the user chose for one tool, or one action inside it. `free` ends when the app marks the tool as changing something; `always` doesn't. */
export type OwnRule = "free" | "always" | "asks" | "off";

export interface App extends BuiltInApp {
  builtIn: boolean;
  access: Access;
  /** Tools that may run without asking, or actions inside one, unless the app marks them. */
  lookups: ReadonlySet<string>;
  /** What the user set to run freely, whatever the app says about it. */
  always: ReadonlySet<string>;
  /** What the user set to ask, whatever the app's access is. */
  asks: ReadonlySet<string>;
  /** What the user switched off for every agent. */
  blocked: ReadonlySet<string>;
}

interface Saved {
  added: AppAddress[];
  /** Per app and tool: true runs freely, false asks. Wins over the built-in list. */
  rules: Record<string, Record<string, boolean>>;
  /** Per app and tool, apart from `rules` so that an older version doesn't take one for the other. */
  choices: Record<string, Record<string, "always" | "off">>;
  /** Per app. One that isn't here asks about everything. */
  access: Record<string, Access>;
  /** Per app: the threads where the user switched it off. */
  off: Record<string, string[]>;
  /** Built-in apps that have worked. The others are only offered. */
  used: string[];
}

/** An app nobody has made any choices for. */
export const newApp = (address: AppAddress): App => ({
  ...address,
  builtIn: false,
  access: "ask",
  lookups: new Set(),
  always: new Set(),
  asks: new Set(),
  blocked: new Set(),
});

/** Requests about the manager itself use this in place of an app's id. */
export const MANAGER_ID = "cli-manager";

/** The connected apps, and which of their tools run freely. Each app has its own private folder. */
export function createAppStore(directory: string, builtIn: BuiltInApp[]) {
  const file = join(directory, "apps.json");
  const read = (): Saved => ({ added: [], rules: {}, choices: {}, access: {}, off: {}, used: [], ...readJson<Partial<Saved>>(file) });

  function list({ added, rules, choices, access } = read()): App[] {
    const known = [...builtIn, ...added.map((app) => ({ ...app, lookups: new Set<string>() }))];
    return known.map((app) => {
      const lookups = new Set(app.lookups);
      const asks = new Set<string>();
      for (const [tool, isFree] of Object.entries(rules[app.id] ?? {})) {
        if (isFree) lookups.add(tool);
        else {
          lookups.delete(tool);
          asks.add(tool);
        }
      }
      const chosen = (choice: "always" | "off") => new Set(Object.entries(choices[app.id] ?? {}).flatMap(([tool, own]) => (own === choice ? [tool] : [])));
      const level = ACCESS.find((known) => known === access[app.id]) ?? "ask";
      return { ...app, access: level, lookups, always: chosen("always"), asks, blocked: chosen("off"), builtIn: builtIn.some(({ id }) => id === app.id) };
    });
  }

  const without = <Value>(record: Record<string, Value> | undefined, name: string) => Object.fromEntries(Object.entries(record ?? {}).filter(([key]) => key !== name));
  /** What is saved, with another rule for one tool. Null leaves it to the app's access. */
  function withRule(saved: Saved, id: string, tool: string, rule: OwnRule | null): Saved {
    const rules: Record<string, boolean> = without(saved.rules[id], tool);
    const choices: Saved["choices"][string] = without(saved.choices[id], tool);
    // An older version doesn't know `off`, so there it asks.
    if (rule === "free" || rule === "asks" || rule === "off") rules[tool] = rule === "free";
    if (rule === "always" || rule === "off") choices[tool] = rule;
    return { ...saved, rules: { ...saved.rules, [id]: rules }, choices: { ...saved.choices, [id]: choices } };
  }

  function folder(id: string): string {
    const path = join(directory, "apps", id);
    mkdirSync(path, { recursive: true, mode: 0o700 });
    return path;
  }

  return {
    list: () => list(),
    folder,
    /** By its short name, or by what a script calls it: `paid_media` is `paid-media`. */
    get(id: string): App {
      const app = list().find((entry) => entry.id === id.replaceAll("_", "-"));
      if (app) return app;
      throw new PluginCliError(`There is no app "${id}".`, { hint: `Connected apps: ${list().map((entry) => entry.id).join(", ")}` });
    },
    /** Why this app can't be added, or null. */
    problemWith({ id, name, url, through }: AppAddress): string | null {
      if (!/^[a-z][a-z0-9-]{1,30}$/.test(id) || id === MANAGER_ID)
        return "Use a short name of lowercase letters, numbers and dashes.";
      if (!/^[\p{L}\p{N} .&'():·-]{1,60}$/u.test(name)) return "Use a plain name of up to 60 letters and numbers.";
      let address: URL;
      try {
        address = new URL(url);
      } catch {
        return "That isn't a web address.";
      }
      // BB holds the address and login of a converted app, and may have several accounts at one address.
      if (!through) {
        if (address.protocol !== "https:") return "The address must start with https://.";
        if (address.username || address.password || /key|token|secret|password/i.test(address.search))
          return "That address has a password or key in it. Use the address without it.";
      }
      const isSame = (app: App) =>
        through ? app.through?.connection === through.connection : !app.through && new URL(app.url).href === address.href;
      const clash = list().find((app) => app.id === id || app.name.toLowerCase() === name.toLowerCase() || isSame(app));
      return clash ? `${clash.name} (${clash.id}) already uses that short name, name or address.` : null;
    },
    add(app: AppAddress): void {
      const saved = read();
      writePrivate(file, { ...saved, added: [...saved.added, { ...app, since: Date.now() }] });
    },
    setKey(id: string, key: AppKey): void {
      const saved = read();
      writePrivate(file, { ...saved, added: saved.added.map((app) => (app.id === id ? { ...app, key } : app)) });
    },
    /** Whether the user has this app. A built-in one counts once it has worked. */
    isTheirs: (app: App): boolean => !app.builtIn || read().used.includes(app.id),
    markUsed(id: string): void {
      const saved = read();
      if (!saved.used.includes(id)) writePrivate(file, { ...saved, used: [...saved.used, id] });
    },
    /** Forgets the sign-in, the reviewed tools and, unless it is built in, the app. */
    remove(id: string): void {
      const { added, rules, choices, access, off, used } = read();
      writePrivate(file, {
        added: added.filter((app) => app.id !== id),
        rules: without(rules, id),
        choices: without(choices, id),
        access: without(access, id),
        off: without(off, id),
        used: used.filter((entry) => entry !== id),
      });
      rmSync(folder(id), { recursive: true, force: true });
    },
    isOn: (id: string, threadId: string | undefined): boolean => !threadId || !read().off[id]?.includes(threadId),
    setOn(id: string, threadId: string, isOn: boolean): void {
      const saved = read();
      const others = (saved.off[id] ?? []).filter((thread) => thread !== threadId);
      writePrivate(file, { ...saved, off: { ...saved.off, [id]: isOn ? others : [...others, threadId] } });
    },
    forgetThread(threadId: string): void {
      const saved = read();
      const off = Object.fromEntries(Object.entries(saved.off).map(([id, threads]) => [id, threads.filter((thread) => thread !== threadId)]));
      writePrivate(file, { ...saved, off });
    },
    /** Every name the user has a rule for. */
    ruleNames(id: string): string[] {
      const { rules, choices } = read();
      return [...new Set([...Object.keys(rules[id] ?? {}), ...Object.keys(choices[id] ?? {})])];
    },
    /** `ended` lose their rule if it lets them run freely, such as the ones for actions inside a tool that asks again. */
    setRules(id: string, tools: string[], rule: OwnRule | null, ended: string[] = []): void {
      let saved = read();
      for (const tool of ended) if (saved.rules[id]?.[tool] || saved.choices[id]?.[tool] === "always") saved = withRule(saved, id, tool, null);
      for (const tool of tools) saved = withRule(saved, id, tool, rule);
      writePrivate(file, saved);
    },
    /** The app as it would be without the user's own rule for this tool. */
    withoutRule: (id: string, tool: string): App => list(withRule(read(), id, tool, null)).find((app) => app.id === id)!,
    setAccess(ids: string[], access: Access): void {
      const saved = read();
      writePrivate(file, { ...saved, access: { ...saved.access, ...Object.fromEntries(ids.map((id) => [id, access])) } });
    },
  };
}
