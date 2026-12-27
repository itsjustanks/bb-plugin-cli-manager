// A BB with a stand-in Search Atlas, for the tests that run scripts.
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createFakePluginHost, makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import { afterEach, expect, vi } from "vitest";
import { createAppStore, type AppAddress } from "../lib/app-store";
import { searchAtlas } from "../lib/apps/search-atlas";
import type { Overview, PageTool } from "../lib/contract";
import { createPlugin } from "../lib/plugin";

const STUB = fileURLToPath(new URL("./stub-mcp.mjs", import.meta.url));
const BROWSER = { "content-type": "application/json", origin: "https://bb.test", "sec-fetch-mode": "cors" };
export const WHY = ["--why", "Pauses the winter campaigns."];
const hosts: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const dispose of hosts.splice(0)) await dispose();
});

/** Files on the agent's machine, by their full path. */
type Files = Record<string, string | Buffer>;

export async function setup(added: AppAddress[] = [], { files = {}, connections = [], environmentId = "env_1" }: { files?: Files; connections?: Array<{ slug: string; name: string }>; environmentId?: string | null } = {}) {
  const logs = mkdtempSync(join(tmpdir(), "cli-manager-code-"));
  const host = createFakePluginHost({
    pluginId: "cli-manager",
    sdk: {
      threads: { send: async () => ({}) as never, get: async () => ({ environmentId }) as never },
      environments: { get: async () => ({ hostId: "host_agent", path: "/work" }) as never },
      files: {
        read: async ({ path }: { path: string }) => {
          const file = files[path];
          if (file === undefined) throw new Error("no such file");
          return (typeof file === "string" ? { content: file, contentEncoding: "utf8" } : { content: file.toString("base64"), contentEncoding: "base64" }) as never;
        },
      },
      plugins: {
        callRpc: async ({ method }: { method: string }) => {
          if (method !== "connections.list") throw new Error(`${method} isn't here`);
          const listed = connections.map((connection, index) => ({ id: `con_${index}`, url: "https://apps.test/mcp", enabled: true, homeProjectId: null, headerNames: [], projects: [], ...connection }));
          return { connections: listed, projects: [] } as never;
        },
      },
    },
    appUrl: "https://bb.test",
    agentSkillIds: ["cli-manager"],
  });
  const { bb } = host;
  let { harness } = host;
  hosts.push(() => harness.lifecycle.dispose());
  // BB lets the agent go on once a tool call opens a card, and knows the call by the work it began in.
  const call = new AsyncLocalStorage<{ opened: number }>();
  const requestInput = bb.ui.requestInput;
  bb.ui.requestInput = (...given) => {
    const during = call.getStore();
    if (during) during.opened += 1;
    return requestInput(...given);
  };
  const plugin = createPlugin([searchAtlas], (app) => ({ command: process.execPath, args: [STUB], env: { STUB_LOG: join(logs, app.id) } }));
  const store = createAppStore(bb.storage.experimental_directory(), []);
  for (const app of added) store.add(app);
  await plugin(bb);
  const lines = (name: string) => {
    try {
      return readFileSync(join(logs, name), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { name: string; arguments: unknown });
    } catch {
      return [];
    }
  };
  const cards = () => harness.inspection.pendingInteractions;
  const card = async () => {
    await vi.waitFor(() => expect(cards()).toHaveLength(1), { timeout: 10_000 });
    return cards()[0]! as { id: string; payload: Record<string, string> };
  };
  return {
    cards,
    card,
    calls: (app = "searchatlas") => lines(app),
    overview: () => harness.behavior.callRpc("overview", null) as Promise<Overview>,
    tools: async (app: string) => (await (harness.behavior.callRpc("tools", { app }) as Promise<{ tools: PageTool[] }>)).tools,
    change: async (body: object) =>
      ((await harness.behavior.fetchHttp("POST", "/change", { headers: BROWSER, body: JSON.stringify(body) } as never)) as Response).status,
    connections: () => lines("searchatlas.connections").length,
    messages: () => harness.inspection.sdk.callsTo("threads.send").map((call) => JSON.stringify(call)),
    async restart() {
      ({ harness } = await harness.lifecycle.reload(plugin));
      harness.behavior.runService("script-messages");
    },
    cancel: (id: string) => harness.behavior.cancelInteraction(id),
    readFrom: () => harness.inspection.sdk.callsTo("files.read").map((call) => JSON.stringify(call)),
    /** A call to one of the tools, with what the agent reads and whether BB let it go on. */
    async tool(name: string, input: object, { threadId = "thr_1", signal = new AbortController().signal } = {}) {
      const during = { opened: 0 };
      const result = await call.run(during, () => harness.behavior.callAgentTool(name, input, { threadId, signal }));
      const { content, isError = false } = typeof result === "string" ? { content: [{ type: "text" as const, text: result }] } : result;
      return { text: content.map((part) => (part.type === "text" ? part.text : "")).join("\n"), isError, letGo: during.opened > 0 };
    },
    session: (threadId = "thr_1") =>
      harness.behavior.resolveAgentConfiguration(makePluginAgentConfigurationContext({ thread: { id: threadId } })),
    cliIn: (cwd: string, ...argv: string[]) => harness.behavior.runCli(argv, { threadId: "thr_1", cwd } as never),
    cli: (...argv: string[]) => harness.behavior.runCli(argv, { threadId: "thr_1" } as never),
    code: (script: string, ...extra: string[]) => harness.behavior.runCli(["code", script, ...extra], { threadId: "thr_1" } as never),
    async approve(always = false) {
      const { id, payload } = await card();
      const response = (await harness.behavior.fetchHttp("POST", "/approval-code", {
        headers: BROWSER,
        body: JSON.stringify({ requestId: payload.requestId }),
      } as never)) as Response;
      const { code } = (await response.json()) as { code: string };
      harness.behavior.submitInteraction(id, { decision: "approve", code, ...(always ? { always } : {}) });
    },
  };
}
