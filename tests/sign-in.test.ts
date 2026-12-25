// Signs in to a stand-in Search Atlas that uses real OAuth over HTTP.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import { afterEach, expect, test, vi } from "vitest";
import { searchAtlas } from "../lib/apps/search-atlas";
import { createPlugin } from "../lib/plugin";
import { CALLBACK_PATH, CALLBACK_PORT } from "../lib/sign-in";

const closers: Array<() => unknown> = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

/** The first token lasts `lifetime` seconds; renewed ones last an hour. */
async function startAtlas(lifetime: number, isOpen = false) {
  const grants: string[] = [];
  let valid = "";
  const server: Server = createServer(async (request, response) => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    let body = "";
    for await (const chunk of request) body += chunk;
    const json = (value: unknown, status = 200, headers = {}) =>
      response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(value));
    const path = request.url!.split("?")[0]!;

    if (isOpen && path !== "/mcp") return json({}, 404); // an app without a login has no login pages
    if (path.startsWith("/.well-known/oauth-protected-resource")) return json({ resource: `${base}/mcp`, authorization_servers: [base] });
    if (path.startsWith("/.well-known/"))
      return json({
        issuer: base,
        authorization_endpoint: `${base}/authorize`,
        token_endpoint: `${base}/token`,
        registration_endpoint: `${base}/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none"],
      });
    if (path === "/register") return json({ ...(JSON.parse(body) as object), client_id: "client" }, 201);
    if (path === "/token") {
      grants.push(new URLSearchParams(body).get("grant_type")!);
      valid = `token-${grants.length}`;
      return json({ access_token: valid, refresh_token: "refresh", token_type: "Bearer", expires_in: grants.length === 1 ? lifetime : 3600 });
    }
    if (path !== "/mcp") return json({}, 404);
    if (!isOpen && (!valid || request.headers.authorization !== `Bearer ${valid}`))
      return json({ error: "invalid_token" }, 401, {
        "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`,
      });
    if (request.method !== "POST") return json({}, 405);
    const { id, method, params } = JSON.parse(body) as { id?: number; method: string; params?: { protocolVersion?: string; name?: string } };
    if (id === undefined) return response.writeHead(202).end();
    const results: Record<string, unknown> = {
      initialize: { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "stub", version: "1" } },
      "tools/list": { tools: [{ name: "get_balance", description: "Credit balance.", inputSchema: { type: "object" } }] },
      "tools/call": { content: [{ type: "text", text: `ran ${params?.name}` }] },
    };
    const result = results[method];
    return json({ jsonrpc: "2.0", id, ...(result ? { result } : { error: { code: -32601, message: "Method not found" } }) });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(() => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    grants,
    signEveryoneOut: () => (valid = "nobody"),
  };
}

async function setup(lifetime = 3600, isOpen = false) {
  const atlas = await startAtlas(lifetime, isOpen);
  const { bb, harness } = createFakePluginHost({
    pluginId: "cli-manager",
    settings: { bbAddress: "https://bb.test/" },
    sdk: { threads: { send: async () => ({}) as never } },
  });
  closers.push(() => harness.lifecycle.dispose());
  await createPlugin([searchAtlas], (_app, address) => ({
    baseUrl: atlas.url,
    auth: "oauth",
    oauthRedirectUrl: `${address}${CALLBACK_PATH}`,
    oauthCallbackListen: `127.0.0.1:${CALLBACK_PORT}`,
  }))(bb);
  const run = (...argv: string[]) => harness.behavior.runCli(argv, { threadId: "thr_1" } as never);
  const callback = (query: string) => harness.behavior.fetchHttp("GET", `/oauth/callback?${query}`, {} as never) as Promise<Response>;
  const open = (search: string) => harness.behavior.fetchHttp("GET", `/sign-in${search}`, {} as never) as Promise<Response>;
  const messages = () => JSON.stringify(harness.inspection.sdk.callsTo("threads.send"));
  /** Undefined when the app isn't there, and null when it needs a sign-in. */
  const toolCount = async () =>
    ((await harness.behavior.callRpc("apps", { threadId: "thr_1" })) as { apps: Array<{ tools: number | null }> }).apps[0]?.tools;
  return { atlas, run, open, callback, messages, toolCount };
}
type World = Awaited<ReturnType<typeof setup>>;

/** Opens the user's link, and returns where it sends them. */
async function openLink({ run, open }: World) {
  const { stdout } = await run("sign-in", "searchatlas");
  const link = new URL(/https?:\S+/.exec(stdout)![0]);
  expect(link.origin + link.pathname).toBe("https://bb.test/api/v1/plugins/cli-manager/http/sign-in");
  return await open(link.search);
}

async function signIn(world: World) {
  const sent = await openLink(world);
  expect(sent.status).toBe(302);
  const address = new URL(sent.headers.get("location")!);
  expect(address.searchParams.get("redirect_uri")).toBe(`https://bb.test${CALLBACK_PATH}`);
  const page = await (await world.callback(`code=abc&state=${address.searchParams.get("state")}`)).text();
  expect(page).toContain("Signed in to Search Atlas");
  expect(page).toContain("1 tool is ready"); // so it really worked
  expect(page).toContain("Which keywords does my site rank for");
  await vi.waitFor(() => expect(world.messages()).toContain("signed in. 1 tools"), { timeout: 10_000 });
}

test("signing in comes back through BB, then lookups work", async () => {
  const world = await setup();
  expect(await world.run("run", "searchatlas", "get_balance")).toMatchObject({ exitCode: 1, stderr: expect.stringContaining("bb cli-manager sign-in searchatlas") });
  await signIn(world);
  expect(await world.run("run", "searchatlas", "get_balance")).toMatchObject({ exitCode: 0, stdout: "ran get_balance\n" });
  expect((await world.run("sign-in", "searchatlas")).stdout).toContain("No sign-in is needed");
});

test("an expiring sign-in renews without the user", async () => {
  const world = await setup(62); // mcporter renews a token in its last 60 seconds
  await signIn(world);
  await new Promise((resolve) => setTimeout(resolve, 2_500));
  expect(await world.run("run", "searchatlas", "get_balance")).toMatchObject({ exitCode: 0, stdout: "ran get_balance\n" });
  expect(world.atlas.grants).toEqual(["authorization_code", "refresh_token"]);
});

test("a callback nobody is waiting for is refused", async () => {
  const world = await setup();
  expect((await world.callback("code=abc&state=x")).status).toBe(400);
});

test("an app without a login needs no link", async () => {
  const world = await setup(3600, true);
  expect((await world.run("sign-in", "searchatlas")).stdout).toContain("No sign-in is needed");
  expect(await world.run("run", "searchatlas", "get_balance")).toMatchObject({ exitCode: 0, stdout: "ran get_balance\n" });
});

test("the same link works again after a sign-in that was never finished", async () => {
  const world = await setup();
  for (const _visit of [1, 2]) expect((await openLink(world)).status).toBe(302);
  expect(world.messages()).toBe("[]"); // an unfinished sign-in doesn't disturb the thread
  await signIn(world);
});

test("a link for an app that is gone says so", async () => {
  const world = await setup();
  expect((await world.open("?app=nope")).status).toBe(404);
});

test("a well-known app is added once its sign-in is done, and not before", async () => {
  const world = await setup();
  const sent = await world.open("?new=linear");
  expect(sent.status).toBe(302);
  expect(await world.toolCount()).toBeUndefined();

  const refused = await world.callback("error=access_denied&state=x");
  expect(await refused.text()).toContain("Linear didn’t sign you in");
  expect(await world.toolCount()).toBeUndefined();

  const again = new URL((await world.open("?new=linear")).headers.get("location")!);
  const page = await (await world.callback(`code=abc&state=${again.searchParams.get("state")}`)).text();
  expect(page).toContain("Signed in to Linear");
  expect(page).toContain("open Linear issues");
  expect(await world.toolCount()).toBe(1);
});

test("the section offers a sign-in once it stops working, and nothing before the first one", async () => {
  const world = await setup();
  expect(await world.toolCount()).toBeUndefined();
  await signIn(world);
  expect(await world.toolCount()).toBe(1);
  world.atlas.signEveryoneOut();
  expect(await world.run("run", "searchatlas", "get_balance")).toMatchObject({ exitCode: 1 });
  expect(await world.toolCount()).toBeNull();
});
