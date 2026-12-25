import type { App, AppAddress, createAppStore } from "./app-store";
import { isOnSomewhere, type BbMcp, type Connection, type FoundOutside, type Size } from "./bb-mcp";
import type { MachineSettings, McpConnection } from "./contract";
import type { Tool } from "./gate";
import { messageOf } from "./text";

/** From here on, a connection is worth converting: a tenth of a 200,000-token chat. */
const HEAVY = 20_000;
const SMALL_CHAT = 200_000;
const PLAIN = "en-US"; // the same number for agents and people, whatever the server's language

const isHttps = (url: string) => URL.canParse(url) && new URL(url).protocol === "https:";
export const sameAddress = (left: string, right: string) =>
  URL.canParse(left) && URL.canParse(right) && new URL(left).href === new URL(right).href;
const holds = (app: App, connection: Connection) =>
  app.through ? app.through.connection === connection.id : sameAddress(app.url, connection.url);

/** What to do about a connection, and why. */
export function adviseOn(connection: Connection, isOn: boolean, size: Size | null): Pick<McpConnection, "size" | "advice" | "why" | "convert"> {
  const keep = (why: string, convert: McpConnection["convert"], known: McpConnection["size"] = null) =>
    ({ size: known, advice: "keep", why, convert }) as const;
  if (connection.homeProjectId) return keep("It belongs to one project, and apps here work in every chat.", null);
  if (!size) return { size: null, advice: "checking", why: "Checking how much space it takes.", convert: null };
  if ("problem" in size) {
    const canSignIn = connection.headerNames.length === 0 && isHttps(connection.url);
    return /sign in/i.test(size.problem)
      ? keep("You haven't signed in to it, so chats load nothing from it.", canSignIn ? "sign-in" : null)
      : keep(`BB can't reach it. ${size.problem}`, null);
  }
  const count = `${size.tools} ${size.tools === 1 ? "tool" : "tools"}`;
  if (size.tokens >= HEAVY)
    return {
      size,
      advice: isOn ? "convert" : "keep",
      why: isOn
        ? `Its ${count} can take ${Math.round((size.tokens / SMALL_CHAT) * 100)}% of a ${SMALL_CHAT.toLocaleString(PLAIN)}-token chat before any work starts.`
        : `It's switched off, so it takes no space. Its ${count} are too many to load, so convert it if agents need it.`,
      convert: "one-click",
    };
  if (!isOn) return keep("It's switched off, so it takes no space. Convert it if agents need it.", "one-click", size);
  return keep(`Its ${count} take little space. It's fine as it is.`, "one-click", size);
}

/** Moves BB's MCP connections into CLI Manager, and back. */
export function createConverter(options: {
  mcp: BbMcp;
  apps: ReturnType<typeof createAppStore>;
  refreshTools: (app: App) => Promise<Tool[]>;
}) {
  const { mcp, apps } = options;

  // One at a time, so two clicks can't move the same connection twice.
  let last: Promise<unknown> = Promise.resolve();
  function inTurn<Result>(job: () => Promise<Result>): Promise<Result> {
    const next = last.then(job, job);
    last = next.catch(() => {});
    return next;
  }

  /** A free short name and a name the approval card can show. */
  function addressFor(name: string, url: string, wish = name): AppAddress {
    const plain = name.replace(/[^\p{L}\p{N} .&'():·-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "App";
    const words = wish.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 28).replace(/-+$/, "");
    const base = words.length > 1 ? words : `app-${words || "new"}`;
    const taken = new Set(apps.list().map(({ id }) => id));
    let id = base;
    for (let next = 2; taken.has(id); next += 1) id = `${base}-${next}`;
    return { id, name: plain, url };
  }

  async function connections(): Promise<{ mcp: McpConnection[]; alsoInMcp: Set<string>; canRead: boolean; has: (url: string) => boolean }> {
    const found = await mcp.read().catch(() => null);
    const { connections: all, projects } = found ?? { connections: [], projects: [] };
    const known = apps.list();
    const rank = { convert: 0, checking: 1, keep: 2 };
    return {
      canRead: found !== null,
      has: (url) => all.some((connection) => sameAddress(connection.url, url)),
      alsoInMcp: new Set(
        known.filter((app) => all.some((connection) => holds(app, connection) && isOnSomewhere(connection, projects))).map(({ id }) => id),
      ),
      mcp: all
        .filter((connection) => URL.canParse(connection.url) && !known.some((app) => holds(app, connection)))
        .map((connection): McpConnection => {
          const on = isOnSomewhere(connection, projects);
          const { id, name, url } = connection;
          return { id, name, url, host: new URL(url).host, on, ...adviseOn(connection, on, mcp.sizeOf(connection)) };
        })
        .sort(
          (a, b) =>
            rank[a.advice] - rank[b.advice] ||
            Number(!a.convert) - Number(!b.convert) ||
            (b.size?.tokens ?? 0) - (a.size?.tokens ?? 0),
        ),
    };
  }

  /** Resolves to the new app's id. Nothing changes if any step fails. */
  async function convert(reference: string): Promise<string> {
    const connection = (await mcp.read()).connections.find(({ id, slug }) => id === reference || slug === reference);
    if (!connection) throw new Error("BB doesn't have that connection any more.");
    const advice = adviseOn(connection, true, await mcp.measure(connection));
    if (!advice.convert) throw new Error(advice.why);

    const address = addressFor(connection.name, connection.url);
    if (advice.convert === "sign-in") {
      const problem = apps.problemWith(address);
      if (problem) throw new Error(problem);
      apps.add(address);
      void options.refreshTools(apps.get(address.id)).catch(() => {});
      return address.id;
    }

    const before = { enabled: connection.enabled, projects: connection.projects };
    const through = { connection: connection.id, slug: connection.slug, before };
    const problem = apps.problemWith({ ...address, through });
    if (problem) throw new Error(problem);
    through.before = await mcp.takeOver(connection);
    try {
      apps.add({ ...address, through });
      await options.refreshTools(apps.get(address.id));
    } catch (error) {
      apps.remove(address.id);
      await mcp.giveBack(connection.id, through.before);
      throw new Error(`BB couldn't hand it over, so nothing was changed. ${messageOf(error)}`);
    }
    return address.id;
  }

  /** Forgets an app. A converted one goes back to BB's MCP connections, as it was. */
  async function remove(app: App): Promise<void> {
    if (app.through) await mcp.giveBack(app.through.connection, app.through.before);
    apps.remove(app.id);
  }

  async function outside(): Promise<MachineSettings[]> {
    const known = apps.list();
    return (await mcp.outside()).map(({ machine, problem, found }) => ({
      machine,
      problem,
      found: found
        .filter((entry): entry is FoundOutside & { url: string } => entry.transport === "http" && entry.url !== null && isHttps(entry.url))
        .map(({ key, name, agent, path, url, source, needsValues }) => ({
          id: `${machine}:${key}`,
          name,
          agent,
          path,
          url,
          host: new URL(url).host,
          state: known.some((app) => sameAddress(app.url, url)) ? "added" : needsValues.length > 0 ? "key" : "ready",
          remove: removal(source, name),
        })),
    }));
  }

  return {
    connections,
    convert: (reference: string) => inTurn(() => convert(reference)),
    remove: (app: App) => inTurn(() => remove(app)),
    outside,
    addressFor,
    keepOff: () =>
      inTurn(() => mcp.keepOff(apps.list().flatMap(({ through }) => through?.connection ?? []))),
  };
}

function removal(source: string, name: string): string | null {
  const quoted = `'${name.replace(/'/g, `'\\''`)}'`;
  if (source === "claude-user") return `claude mcp remove ${quoted} --scope user`;
  if (source === "codex-config") return `codex mcp remove ${quoted}`;
  return null;
}
