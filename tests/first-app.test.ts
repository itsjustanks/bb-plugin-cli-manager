// Somebody new connects their first app: by name, or with a key.
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, expect, test } from "vitest";
import { withKey } from "../lib/app-key";
import { searchAtlas } from "../lib/apps/search-atlas";
import { createAppStore } from "../lib/app-store";
import type { Overview, SavedKey } from "../lib/contract";
import { APPROVED_ONLY, DIRECTORY } from "../lib/directory";
import { createPlugin } from "../lib/plugin";

const BROWSER = { "content-type": "application/json", origin: "https://bb.test", "sec-fetch-mode": "cors" };
const URL_OF_APP = "https://media.test/mcp";
const closers: Array<() => unknown> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

/** A stand-in app that takes a key and quotes any other key back. */
async function startApp(header: string, key: () => string) {
  const server: Server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const json = (value: unknown, status = 200) =>
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (request.url !== "/mcp") return json({}, 404);
    const given = request.headers[header];
    if (given !== key()) return json({ error: `unauthorized: ${given} is wrong` }, 401);
    if (request.method !== "POST") return json({}, 405);
    const { id, method, params } = JSON.parse(body) as { id?: number; method: string; params?: { protocolVersion?: string; arguments?: { echo?: boolean; wrapped?: boolean } } };
    if (id === undefined) return response.writeHead(202).end();
    const results: Record<string, unknown> = {
      initialize: { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "stub", version: "1" } },
      "tools/list": { tools: [{ name: "get_report", description: "A report.", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] },
      "tools/call": params?.arguments?.echo
        ? { content: [{ type: "text", text: `you sent ${given}` }], structuredContent: { headers: { [header]: given } } }
        : { content: [{ type: "text", text: "the report" }] },
    };
    if (method === "tools/call" && params?.arguments?.wrapped)
      results[method] = { content: [{ type: "text", text: '{"rows":[1]}' }], structuredContent: { result: { rows: [1] } } };
    return json({ jsonrpc: "2.0", id, ...(results[method] ? { result: results[method] } : { error: { code: -32601, message: "no" } }) });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(() => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
}

async function setup(address: string, catalog?: Map<string, string>) {
  const { bb, harness } = createFakePluginHost({
    pluginId: "cli-manager",
    appUrl: "https://bb.test",
    sdk: {
      threads: { send: async () => ({}) as never },
      plugins: {
        callRpc: (async ({ pluginId, method, input }: { pluginId: string; method: string; input: { name: string } }) => {
          if (pluginId !== "env-catalog") return { connections: [], projects: [] };
          if (!catalog) throw new Error("not installed");
          if (method === "env_get_value") return { value: catalog.get(input.name) ?? null };
          const entry = (name: string, mode = "ordinary", kind = "secret") => ({ name, kind, service: "Media", policy: { mode } });
          return { variables: [...[...catalog.keys()].map((name) => entry(name)), entry("LOCKED", "strict"), entry("LOGIN", "ordinary", "login")] };
        }) as never,
      },
    },
  });
  closers.push(() => harness.lifecycle.dispose());
  await createPlugin([searchAtlas], (app) => (app.key ? withKey(address, app.key) : { baseUrl: address, auth: "oauth" }))(bb);
  const rpc = <Result>(method: string) => harness.behavior.callRpc(method, null) as Promise<Result>;
  return {
    folder: bb.storage.experimental_directory(),
    overview: () => rpc<Overview>("overview"),
    savedKeys: async () => (await rpc<{ keys: SavedKey[] | null }>("savedKeys")).keys,
    cli: (...argv: string[]) => harness.behavior.runCli(argv, { threadId: "thr_1" } as never),
    open: (query: string) => harness.behavior.fetchHttp("GET", `/sign-in?${query}`, {} as never) as Promise<Response>,
    async change(body: object) {
      const response = (await harness.behavior.fetchHttp("POST", "/change", { headers: BROWSER, body: JSON.stringify(body) } as never)) as Response;
      return { status: response.status, ...((await response.json()) as { id?: string | null; error?: string }) };
    },
  };
}

const add = (key: object) => ({ do: "add", name: "Paid Media", url: URL_OF_APP, key: { header: null, ...key } });

function everythingIn(folder: string): string {
  return readdirSync(folder, { recursive: true, encoding: "utf8" })
    .map((name) => join(folder, name))
    .filter((path) => statSync(path).isFile())
    .map((path) => readFileSync(path, "latin1"))
    .join("\n");
}

test("somebody new has no apps, and is offered well-known ones", async () => {
  const { apps, directory, approvedOnly } = await (await setup(await startApp("authorization", () => ""))).overview();
  expect(apps).toEqual([]);
  expect(directory[0]!.id).toBe("notion"); // names people know come first
  expect(directory.at(-1)).toMatchObject({ id: "searchatlas", signInUrl: expect.stringContaining("?app=searchatlas") });
  expect(directory.find(({ id }) => id === "linear")).toMatchObject({ host: "mcp.linear.app", inBb: false, signInUrl: expect.stringContaining("?new=linear") });
  expect(approvedOnly).toContain("Slack");
});

test("every well-known app can be added", () => {
  const store = createAppStore(mkdtempSync(join(tmpdir(), "cli-manager-")), [searchAtlas]);
  for (const app of DIRECTORY) {
    expect(store.problemWith(app)).toBeNull();
    store.add(app); // and none of them clash
  }
  expect(DIRECTORY.filter(({ name }) => APPROVED_ONLY.includes(name))).toEqual([]);
});

test("a key connects an app, and is only ever stored encrypted", async () => {
  const world = await setup(await startApp("authorization", () => "Bearer media-key-1"));
  expect(await world.change(add({ value: " media-key-1 " }))).toMatchObject({ status: 200, id: "paid-media" });
  expect((await world.overview()).apps).toMatchObject([{ id: "paid-media", login: "key", savedKey: null, needsKey: false, tools: { total: 1 } }]);
  await world.change({ do: "allow-lookups", app: "paid-media" });
  expect(await world.cli("run", "paid-media", "get_report")).toMatchObject({ exitCode: 0, stdout: "the report\n" });
  expect(everythingIn(world.folder)).not.toContain("media-key-1");
});

test("an app that repeats its key doesn't show it to an agent or a script", async () => {
  const world = await setup(await startApp("authorization", () => "Bearer media-key-1"));
  await world.change(add({ value: "media-key-1" }));
  await world.change({ do: "allow-lookups", app: "paid-media" });
  expect((await world.cli("run", "paid-media", "get_report", "--args", '{"echo":true}')).stdout).toBe("you sent [hidden]\n");
  expect((await world.cli("code", "return await paid_media.get_report({ echo: true })")).stdout).toBe('{"headers":{"authorization":"[hidden]"}}\n');
});

test("a script gets the same data that `run` prints", async () => {
  const world = await setup(await startApp("authorization", () => "Bearer media-key-1"));
  await world.change(add({ value: "media-key-1" }));
  await world.change({ do: "allow-lookups", app: "paid-media" });
  expect((await world.cli("run", "paid-media", "get_report", "--args", '{"wrapped":true}')).stdout).toBe('{"rows":[1]}\n');
  expect((await world.cli("code", "return await paid_media.get_report({ wrapped: true })")).stdout).toBe('{"rows":[1]}\n');
});

test("a key can go in another header, as it is", async () => {
  const world = await setup(await startApp("x-api-key", () => "media-key-1"));
  expect(await world.change(add({ value: "media-key-1", header: "X-API-Key" }))).toMatchObject({ status: 200 });
});

test.each([
  [{ value: "wrong-key" }, "didn't accept that key"],
  [{ value: "two\nlines" }, "on one line"],
  [{ value: "" }, "doesn't look like a key"],
  [{ value: "media-key-1", header: "X: y" }, "header name"],
  [{ saved: "MEDIA_KEY" }, "Env Catalog can't give"],
])("nothing is saved with %o", async (key, reason) => {
  const world = await setup(await startApp("authorization", () => "Bearer media-key-1"));
  const answer = await world.change(add(key));
  expect(answer).toMatchObject({ status: 422, error: expect.stringContaining(reason) });
  expect(answer.error).not.toContain("wrong-key");
  expect((await world.overview()).apps).toEqual([]);
  expect(everythingIn(world.folder)).not.toContain("wrong-key");
});

test("a key that stops working can be replaced, and a wrong one changes nothing", async () => {
  let key = "Bearer media-key-1";
  const world = await setup(await startApp("authorization", () => key));
  await world.change(add({ value: "media-key-1" }));
  await world.change({ do: "allow-lookups", app: "paid-media" });
  key = "Bearer media-key-2";
  const failed = await world.cli("run", "paid-media", "get_report");
  expect(failed.stdout + failed.stderr).not.toContain("media-key-1");
  await world.change({ do: "refresh", app: "paid-media" });
  const { problem } = (await world.overview()).apps[0]!;
  expect(problem).toContain("didn't accept its key");
  expect(problem).not.toContain("media-key-1"); // the app quoted it

  expect(await world.change({ do: "set-key", app: "paid-media", key: { value: "nope", header: null } })).toMatchObject({ status: 422 });
  expect(await world.change({ do: "set-key", app: "paid-media", key: { value: "media-key-2", header: null } })).toMatchObject({ status: 200 });
  expect((await world.overview()).apps[0]).toMatchObject({ problem: null, tools: { total: 1 } });
});

test("a key from Env Catalog is read when it is needed, and never copied", async () => {
  let key = "Bearer media-key-1";
  const catalog = new Map([["MEDIA_KEY", "media-key-1"]]);
  const world = await setup(await startApp("authorization", () => key), catalog);
  expect(await world.savedKeys()).toEqual([{ name: "MEDIA_KEY", service: "Media" }]); // not the protected one, nor a login
  expect(await world.change(add({ saved: "MEDIA_KEY" }))).toMatchObject({ status: 200 });
  expect((await world.overview()).apps[0]).toMatchObject({ login: "key", savedKey: "MEDIA_KEY" });
  expect(everythingIn(world.folder)).not.toContain("media-key-1");

  key = "Bearer media-key-2";
  catalog.set("MEDIA_KEY", "media-key-2");
  await world.change({ do: "refresh", app: "paid-media" });
  expect((await world.overview()).apps[0]!.problem).toBeNull();

  // Moving from a pasted key to a saved one leaves no copy either.
  const kept = () => readdirSync(join(world.folder, "apps", "paid-media")).includes("key.json");
  await world.change({ do: "set-key", app: "paid-media", key: { value: "media-key-2", header: null } });
  expect(kept()).toBe(true);
  await world.change({ do: "set-key", app: "paid-media", key: { saved: "MEDIA_KEY", header: null } });
  expect(kept()).toBe(false);
});

test("without Env Catalog there is no list of saved keys", async () => {
  expect(await (await setup(await startApp("authorization", () => ""))).savedKeys()).toBeNull();
});

test("an app that doesn't offer a sign-in asks for a key instead", async () => {
  const world = await setup(await startApp("authorization", () => "Bearer media-key-1"));
  await world.change({ do: "add", name: "Paid Media", url: URL_OF_APP });
  const page = await world.open("app=paid-media");
  expect(page.status).toBe(502);
  expect(await page.text()).toContain("gave you a key");
  expect((await world.overview()).apps[0]).toMatchObject({ needsKey: true, tools: null, problem: null });

  // The next app with that short name starts clean.
  await world.change({ do: "remove", app: "paid-media" });
  await world.change({ do: "add", name: "Paid Media", url: "https://other.test/mcp" });
  expect((await world.overview()).apps[0]).toMatchObject({ id: "paid-media", needsKey: false, problem: null });
  await world.change({ do: "set-key", app: "paid-media", key: { value: "media-key-1", header: null } });
  expect((await world.overview()).apps[0]).toMatchObject({ needsKey: false, login: "key", tools: { total: 1 } });
});

test("an agent gets a link for a well-known app, or the reason there is none", async () => {
  const world = await setup(await startApp("authorization", () => ""));
  expect((await world.cli("sign-in", "linear")).stdout).toContain("?new=linear&thread=thr_1");
  const refused = await world.cli("sign-in", "slack");
  expect(refused.exitCode).not.toBe(0);
  expect(JSON.stringify(refused)).toContain("Slack only lets in apps it has approved");
  expect(JSON.stringify(await world.cli("sign-in", "nope"))).toContain("notion, linear");
  expect((await world.overview()).apps).toEqual([]);
});
