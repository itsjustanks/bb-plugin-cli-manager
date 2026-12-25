import { execFile } from "node:child_process";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { messageOf, tokens } from "./text";

export const PLUGIN = "bb--mcp-gateway";
/** The worker finds BB's pass in this variable, so it is never written to disk. */
export const PASS_VARIABLE = "BB_MCP_PASS";
const PASS_HEADER = "x-bb-mcp-token";
const SIZE_LIFETIME = 10 * 60_000;

const override = z.looseObject({ projectId: z.string(), enabled: z.boolean() });
const connectionSchema = z.looseObject({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  url: z.string(),
  enabled: z.boolean(),
  homeProjectId: z.string().nullable(),
  headerNames: z.array(z.string()),
  /** Projects where it differs from `enabled`. */
  projects: z.array(override),
});
export type Connection = z.infer<typeof connectionSchema>;
const listSchema = z.object({ connections: z.array(connectionSchema), projects: z.array(z.looseObject({ id: z.string() })) });
const toolsSchema = z.object({
  tools: z.array(z.looseObject({ name: z.string(), description: z.string().nullish(), inputSchema: z.unknown() })),
  failed: z.array(z.looseObject({ error: z.string() })),
});
const machinesSchema = z.object({ machines: z.array(z.looseObject({ id: z.string(), name: z.string(), status: z.string() })) });
const scanSchema = z.object({
  found: z.array(
    z.looseObject({
      key: z.string(),
      source: z.string(),
      agent: z.string(),
      path: z.string(),
      name: z.string(),
      transport: z.string(),
      url: z.string().nullable(),
      needsValues: z.array(z.string()),
    }),
  ),
});
export type FoundOutside = z.infer<typeof scanSchema>["found"][number];
const anything = z.unknown();
type Input = Parameters<BbPluginApi["sdk"]["plugins"]["callRpc"]>[0]["input"];

/** What a connection was before it was converted, so that can be undone. */
export interface Before {
  enabled: boolean;
  projects: Array<{ projectId: string; enabled: boolean }>;
}
export type Size = { tools: number; tokens: number } | { problem: string };

/** Asks BB for a pass to its MCP connections. It lasts an hour and works outside any chat. */
export type AskForPass = () => Promise<string>;
export const askBbForPass: AskForPass = () =>
  new Promise((resolve, reject) => {
    // Without a thread or project, or the pass would only reach what is on there.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^BB_(THREAD|PROJECT|ENVIRONMENT)_/.test(name)));
    execFile(process.env.BB_CLI ?? "bb", ["mcp-gateway", "token", "--ttl", "1h", "--json"], { env, timeout: 30_000 }, (error, stdout) => {
      const token = error ? null : z.object({ token: z.string() }).safeParse(parse(stdout)).data?.token;
      if (token) resolve(token);
      else reject(new Error("BB didn't give CLI Manager a pass to its MCP connections.")); // never the output: it may hold one
    });
  });

/**
 * BB's own MCP connections. A converted app keeps its login there: CLI Manager
 * never sees the key, and reaches the app through BB with a pass. The pass works
 * outside any chat, so the connection stays on in BB but is switched off in every
 * project. That is what stops chats loading its tools.
 */
export function createBbMcp(bb: BbPluginApi, options: { askForPass: AskForPass; onChange: () => void; signal: AbortSignal }) {
  const call = async <Output>(method: string, input: Input, output: z.ZodType<Output>): Promise<Output> =>
    output.parse(await bb.sdk.plugins.callRpc({ pluginId: PLUGIN, method, input, outputSchema: output }));
  const setProject = (connection: string, projectId: string, value: "on" | "off" | null) =>
    call("access.setProject", { connection, projectId, override: value }, anything);

  const read = () => call("connections.list", null, listSchema);
  /** Empty when BB's MCP connections are switched off or can't be read. */
  const list = () => read().catch((): z.infer<typeof listSchema> => ({ connections: [], projects: [] }));

  const sizes = new Map<string, { at: number; size: Size | null }>();
  async function measure(connection: Connection): Promise<Size> {
    const size = await call("tools.list", { connection: connection.slug }, toolsSchema)
      .then(({ tools, failed }): Size => {
        if (failed[0]) return { problem: failed[0].error };
        const text = JSON.stringify(tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })));
        return { tools: tools.length, tokens: tokens(text) };
      })
      .catch((error: unknown): Size => ({ problem: messageOf(error) }));
    sizes.set(connection.id, { at: Date.now(), size });
    return size;
  }

  let pass: { token: Promise<string>; expiresAt: number } | undefined;

  return {
    read,
    list,
    measure,
    /** The last known size, or null while it is being measured for the first time. */
    sizeOf(connection: Connection): Size | null {
      const known = sizes.get(connection.id);
      if (!known || Date.now() - known.at > SIZE_LIFETIME) {
        sizes.set(connection.id, { at: Date.now(), size: known?.size ?? null });
        void measure(connection).then(() => !options.signal.aborted && options.onChange());
      }
      return known?.size ?? null;
    },

    /** mcporter's entry for one connection. */
    server: (slug: string) => ({
      baseUrl: `${bb.server.loopbackBaseUrl}/api/v1/plugins/${PLUGIN}/http/mcp?connection=${encodeURIComponent(slug)}`,
      headers: { [PASS_HEADER]: `$env:${PASS_VARIABLE}` },
    }),
    async pass(): Promise<Record<string, string>> {
      if (!pass || pass.expiresAt < Date.now()) {
        const token = options.askForPass();
        pass = { token, expiresAt: Date.now() + 50 * 60_000 };
        token.catch(() => (pass = undefined));
      }
      return { [PASS_VARIABLE]: await pass.token };
    },

    /** Stops every chat loading a connection, and keeps it reachable from here. Resolves to what it was before. */
    async takeOver(connection: Connection): Promise<Before> {
      const before: Before = {
        enabled: connection.enabled,
        projects: connection.projects.map(({ projectId, enabled }) => ({ projectId, enabled })),
      };
      try {
        // Off in the projects first, so switching it on never offers it to a chat.
        for (const { id } of (await read()).projects) await setProject(connection.id, id, "off");
        if (!connection.enabled) await call("connections.update", { connection: connection.id, update: { enabled: true } }, anything);
      } catch (error) {
        await this.giveBack(connection.id, before).catch(() => {});
        throw error;
      }
      return before;
    },
    async giveBack(id: string, before: Before): Promise<void> {
      const { connections, projects } = await read();
      const now = connections.find((connection) => connection.id === id);
      if (!now) return; // removed from BB since
      if (now.enabled !== before.enabled)
        await call("connections.update", { connection: id, update: { enabled: before.enabled } }, anything);
      for (const projectId of new Set([...projects.map((project) => project.id), ...now.projects.map((entry) => entry.projectId)])) {
        const was = before.projects.find((entry) => entry.projectId === projectId);
        await setProject(id, projectId, was ? (was.enabled ? "on" : "off") : null);
      }
    },
    /** Covers projects made since a connection was converted. A choice the user made in BB stays. */
    async keepOff(ids: string[]): Promise<void> {
      if (ids.length === 0) return;
      const { connections, projects } = await read();
      for (const connection of connections.filter(({ id }) => ids.includes(id)))
        for (const { id } of projects)
          if (!connection.projects.some(({ projectId }) => projectId === id)) await setProject(connection.id, id, "off");
    },

    /** Connections in the agents' own settings, on each machine that is online. BB reads them; nothing is changed. */
    async outside(): Promise<Array<{ machine: string; problem: string | null; found: FoundOutside[] }>> {
      const { machines } = await call("imports.machines", null, machinesSchema);
      return await Promise.all(
        machines
          .filter(({ status }) => status === "connected")
          .map(({ id, name }) =>
            call("imports.scan", { hostId: id }, scanSchema).then(
              ({ found }) => ({ machine: name, problem: null, found }),
              (error: unknown) => ({ machine: name, problem: messageOf(error), found: [] }),
            ),
          ),
      );
    },
  };
}
export type BbMcp = ReturnType<typeof createBbMcp>;

/** Whether some chat can load it. */
export function isOnSomewhere(connection: Connection, projects: Array<{ id: string }>): boolean {
  const inProject = (id: string) => connection.projects.find(({ projectId }) => projectId === id)?.enabled ?? connection.enabled;
  if (connection.homeProjectId) return inProject(connection.homeProjectId);
  if (projects.length === 0) return connection.enabled;
  return projects.some(({ id }) => inProject(id));
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
