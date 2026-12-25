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
}

/** An app that ships with the plugin, with the lookups somebody has reviewed. */
export interface BuiltInApp extends AppAddress {
  lookups: ReadonlySet<string>;
  /** What it holds, in a few words, and a first request to try. */
  about?: string;
  example?: string;
}

export interface App extends BuiltInApp {
  builtIn: boolean;
  /** Tools that may run without asking. Every other tool asks. */
  lookups: ReadonlySet<string>;
}

interface Saved {
  added: AppAddress[];
  /** Per app and tool: true runs freely, false asks. Wins over the built-in list. */
  rules: Record<string, Record<string, boolean>>;
  /** Per app: the threads where the user switched it off. */
  off: Record<string, string[]>;
  /** Built-in apps that have worked. The others are only offered. */
  used: string[];
}

/** Requests about the manager itself use this in place of an app's id. */
export const MANAGER_ID = "cli-manager";

/** The connected apps, and which of their tools run freely. Each app has its own private folder. */
export function createAppStore(directory: string, builtIn: BuiltInApp[]) {
  const file = join(directory, "apps.json");
  const read = (): Saved => ({ added: [], rules: {}, off: {}, used: [], ...readJson<Partial<Saved>>(file) });

  function list(): App[] {
    const { added, rules } = read();
    const known = [...builtIn, ...added.map((app) => ({ ...app, lookups: new Set<string>() }))];
    return known.map((app) => {
      const lookups = new Set(app.lookups);
      for (const [tool, isFree] of Object.entries(rules[app.id] ?? {})) {
        if (isFree) lookups.add(tool);
        else lookups.delete(tool);
      }
      return { ...app, lookups, builtIn: builtIn.some(({ id }) => id === app.id) };
    });
  }

  function folder(id: string): string {
    const path = join(directory, "apps", id);
    mkdirSync(path, { recursive: true, mode: 0o700 });
    return path;
  }

  return {
    list,
    folder,
    get(id: string): App {
      const app = list().find((entry) => entry.id === id);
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
      writePrivate(file, { ...saved, added: [...saved.added, app] });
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
      const { added, rules, off, used } = read();
      const without = <Value>(record: Record<string, Value>) => Object.fromEntries(Object.entries(record).filter(([key]) => key !== id));
      writePrivate(file, {
        added: added.filter((app) => app.id !== id),
        rules: without(rules),
        off: without(off),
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
    setRules(id: string, tools: string[], isFree: boolean): void {
      const saved = read();
      const changes = Object.fromEntries(tools.map((tool) => [tool, isFree]));
      writePrivate(file, { ...saved, rules: { ...saved.rules, [id]: { ...saved.rules[id], ...changes } } });
    },
  };
}
