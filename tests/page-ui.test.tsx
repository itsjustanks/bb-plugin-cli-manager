// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { signInPage } from "../lib/sign-in-page";
import { CHANGE_URL } from "../lib/change";
import type { Health, McpConnection, Overview, PageApp, PageTool, PastRequest, SavedKey } from "../lib/contract";

const atlas: PageApp = {
  name: "Atlas",
  id: "atlas",
  host: "atlas.test",
  url: "https://atlas.test/mcp",
  signInUrl: "https://bb.test/sign-in?app=atlas",
  alsoInMcp: false,
  problem: null,
  builtIn: false,
  login: "own",
  savedKey: null,
  needsKey: false,
  example: null,
  lookupsToAllow: 0,
  insideToAllow: 0,
  access: "ask",
  tools: { total: 785, free: 300, inside: 0, asks: 485, off: 0 },
  loadTokens: 58000,
};
const listed = { ...atlas, about: "Search rankings", inBb: false };
const connection: McpConnection = {
  ...atlas,
  id: "source",
  advice: "convert",
  why: "Large tool list",
  convert: "one-click",
  on: true,
  size: { tools: 785, tokens: 58000 },
};
const clear: Health = { days: 7, chatsChecked: 10, chats: [] };
const signedOut = { ...atlas, tools: null, loadTokens: null };
const request: PastRequest = {
  appName: "Atlas",
  tool: "send",
  threadId: "thr_1",
  id: "1",
  why: "Send the report",
  state: "waiting",
  createdAt: 1700000000000,
};
const tool: PageTool = { name: "get_reports", rule: "free", summary: "List campaign reports", choices: ["free", "asks", "off"], runsOthers: false };
const detail = {
  description: "The full description",
  reason: null,
  input: '{"type":"object"}',
  command: "bb cli-manager run atlas get_reports --args '{}'",
};
const unmount: (() => void)[] = [];
afterEach(() => {
  for (const close of unmount.splice(0)) close();
  vi.unstubAllGlobals();
});

async function show(
  overrides: Partial<Overview> = {},
  tools?: PageTool[],
  health: Health = clear,
  keys: SavedKey[] | null = null,
) {
  const data: Overview = {
    knowsAddress: true,
    apps: [atlas],
    guideTokens: 717,
    directory: [listed],
    approvedOnly: ["Slack"],
    hasBbConnections: true,
    mcp: [],
    requests: [],
    commands: [],
    ...overrides,
  };
  const plugin = await loadPluginApp(() => import("../app"));
  const panel = plugin.navPanels[0]!;
  expect(panel).toMatchObject({ path: "home", title: "CLI Manager", icon: "Terminal" });
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => Response.json({ id: null }));
  vi.stubGlobal("fetch", fetch);
  const slot = renderSlot(
    panel,
    { subPath: tools ? "apps/%61tlas" : "" },
    {
      rpc: {
        overview: () => data,
        health: () => health,
        savedKeys: () => ({ keys }),
        outside: () => ({
          machines: [
            {
              machine: "Laptop",
              problem: null,
              found: [
                {
                  ...atlas,
                  name: "News",
                  id: "news",
                  url: "https://news.test",
                  host: "news.test",
                  state: "key",
                  agent: "Codex",
                  path: "settings",
                  remove: null,
                },
                { ...atlas, state: "added", agent: "Claude", path: "settings", remove: "claude mcp remove atlas" },
              ],
            },
          ],
        }),
        tools: () => ({ tools }),
        tool: () => detail,
      },
    },
  );
  unmount.push(() => slot.lifecycle.unmount());
  await slot.findByRole("heading", {
    name: tools ? "Atlas tools" : data.apps.length ? "Your apps" : "Connect your first app",
  });
  if (!tools && data.apps.length && health.chatsChecked) await slot.findByRole("banner");
  return { slot, data, fetch, button: (name: string | RegExp) => slot.getByRole("button", { name }) };
}

test("new users see the picker first and no empty diagnostics, connections or requests", async () => {
  const directory = Array.from({ length: 11 }, (_, i) => ({ ...listed, id: String(i), name: "App " + i }));
  const { slot, button } = await show({ apps: [], directory, hasBbConnections: false });
  expect(slot.getAllByRole("link")).toHaveLength(8);
  expect(slot.getByRole("searchbox", { name: "Search apps" })).toBeTruthy();
  expect(slot.queryByText(/\d tokens|MCP|chat space|Recent requests|BB connections/i)).toBeNull();
  expect(slot.queryByRole("figure")).toBeNull();
  fireEvent.click(button(/Show all/));
  expect(slot.getAllByRole("link")).toHaveLength(11);
});

test("Connect opens sign-in without adding anything, then a new app gets an unsent draft and lookup offer", async () => {
  const { slot, data, fetch, button } = await show({ apps: [] });
  const link = slot.getByRole("link", { name: /Connect Atlas/ });
  expect(link.getAttribute("href")).toBe(listed.signInUrl);
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  fireEvent.click(link);
  expect(slot.getByRole("status").textContent).toContain("other tab");
  expect(slot.getByRole("link")).toBe(link);
  expect(fetch).not.toHaveBeenCalled();
  const example = "Show my search rankings.";
  data.apps = [{ ...atlas, example, lookupsToAllow: 2 }];
  data.directory = [];
  await slot.behavior.experimental_invalidateRpc(null);
  expect(await slot.findByText(/Atlas added/)).toBeTruthy();
  expect(button("Allow 2 lookups")).toBeTruthy();
  fireEvent.click(button("Draft in new chat"));
  expect(slot.inspection.navigateCalls).toContainEqual({
    method: "toCompose",
    options: { initialPrompt: example, focusPrompt: true },
  });
  fireEvent.click(button("Dismiss Atlas example"));
  expect(slot.queryByText(/Show my search rankings/)).toBeNull();
  localStorage.clear();
});

test("returning users can search the picker, see why Slack needs a key, and enter a custom app", async () => {
  const { slot, button } = await show({ hasBbConnections: false, mcp: [connection] });
  expect(slot.queryByRole("heading", { name: "BB connections" })).toBeNull();
  fireEvent.click(button("Add app"));
  const search = slot.getByRole("searchbox");
  fireEvent.change(search, { target: { value: "sla" } });
  expect(slot.getByText(/only lets in apps/)).toBeTruthy(); // while still typing
  expect(slot.queryByLabelText("App name")).toBeNull();
  fireEvent.change(search, { target: { value: "slack" } });
  expect(slot.getByText(/only lets in apps/)).toBeTruthy();
  expect(slot.queryByRole("link", { name: /Connect/ })).toBeNull();
  fireEvent.click(button("Another app"));
  expect(slot.getByDisplayValue("Slack")).toBeTruthy();
  fireEvent.change(search, { target: { value: "Visual Studio" } });
  expect((slot.getByLabelText("App name") as HTMLInputElement).value).toBe("Visual Studio");
});

test("an app in BB points to its existing connection, including ones tucked away", async () => {
  const { slot, button } = await show({
    apps: [],
    directory: [{ ...listed, inBb: true }],
    mcp: [{ ...connection, advice: "keep" }],
  });
  expect(slot.queryByRole("link", { name: /Connect/ })).toBeNull();
  fireEvent.click(button(/Review conversion for Atlas/));
  expect(document.activeElement?.contains(button("Convert Atlas"))).toBe(true);
});

test("known costs add up and a missing tool list offers sign-in in a new tab", async () => {
  const { slot, button } = await show({
    apps: [atlas, { ...atlas, id: "other", name: "Other", loadTokens: 2100 }, { ...signedOut, id: "news", name: "News" }],
  });
  expect(slot.getByText(/60,100/)).toBeTruthy();

  const row = within(slot.getByRole("region", { name: "News" }));
  expect(row.getByText("Needs sign-in")).toBeTruthy();
  const link = row.getByRole("link", { name: /Sign in to News/ });
  expect(link.getAttribute("href")).toBe(atlas.signInUrl);
  expect(link.getAttribute("target")).toBe("_blank");
  fireEvent.click(button("View tools for Atlas"));
  expect(slot.inspection.navigateCalls).toContainEqual({
    method: "toPluginPanel",
    path: "home",
    options: { subPath: "apps/atlas" },
  });
});

test("an app problem and an unsupported connection explain what went wrong", async () => {
  const { slot, fetch, button } = await show({
    apps: [{ ...signedOut, problem: "App unavailable" }],
    mcp: [{ ...connection, convert: null, advice: "keep", name: "Broker", why: "This connection uses a key." }],
  });
  expect(slot.getByRole("alert").textContent).toBe("App unavailable");
  expect(slot.queryByRole("link", { name: /Sign in to Atlas/ })).toBeNull();
  expect(slot.getByText(/uses a key/)).toBeTruthy();

  expect(slot.queryByRole("button", { name: /Convert Broker/ })).toBeNull();
  fireEvent.click(button("Check again"));
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      CHANGE_URL,
      expect.objectContaining({ body: JSON.stringify({ do: "refresh", app: "atlas" }) }),
    ),
  );
});

test("duplicate access warns about MCP and opens its settings", async () => {
  const { slot, button } = await show({ apps: [{ ...atlas, alsoInMcp: true }] });
  expect(slot.getByText(/where nothing asks you first/)).toBeTruthy();
  fireEvent.click(button("Open MCP settings"));
  expect(slot.inspection.navigateCalls).toContainEqual({
    method: "experimental_toPluginManagement",
    pluginId: "bb--mcp-gateway",
  });
});

test.each(["form", "connection"])("add via %s focuses the returned app and offers sign-in", async (source) => {
  const { slot, data, fetch, button } = await show({ apps: [], mcp: [{ ...connection, convert: "sign-in" }] });
  fetch.mockResolvedValueOnce(Response.json({ id: "atlas" }));
  if (source === "form") {
    fireEvent.click(button("Another app"));
    fireEvent.change(slot.getByLabelText("App name"), { target: { value: atlas.name } });
    const url = slot.getByLabelText("Address") as HTMLInputElement;
    fireEvent.change(url, { target: { value: "http://atlas.test" } });
    expect(url.checkValidity()).toBe(false);
    fireEvent.change(url, { target: { value: atlas.url } });
    fireEvent.submit(url.form!);
  } else {
    fireEvent.click(button(/Add to sign in Atlas/));
  }
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      CHANGE_URL,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(
          source === "form" ? { do: "add", name: atlas.name, url: atlas.url } : { do: "convert", connection: "source" },
        ),
      }),
    ),
  );
  data.apps = [signedOut];
  data.mcp = [];
  await slot.behavior.experimental_invalidateRpc(null);
  expect(await slot.findByText(/Sign in to finish/)).toBeTruthy();
  expect(document.activeElement).toBe(slot.getByRole("region", { name: "Atlas" }));
  expect(slot.getByRole("link", { name: /Sign in to Atlas/ })).toBeTruthy();
});

test("disconnect waits for confirmation and keeps the app visible if refused", async () => {
  const { slot, fetch, button } = await show();
  fireEvent.click(button("Manage Atlas"));
  fireEvent.click(button("Disconnect"));
  fireEvent.click(button("Cancel"));
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(button("Disconnect"));
  fetch.mockResolvedValueOnce(Response.json({ error: "Try later." }, { status: 422 }));
  fireEvent.click(button("Yes, disconnect"));
  expect((await slot.findByRole("alert")).textContent).toContain("Try later.");
  expect(slot.getByText("Atlas")).toBeTruthy();
  expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toEqual({ do: "remove", app: "atlas" });
});

test("a connected app has no sign-in, and a built-in one that is signed out has nothing to disconnect", async () => {
  const { slot } = await show({ apps: [atlas, { ...signedOut, id: "news", name: "News", builtIn: true }] });
  expect(within(slot.getByRole("region", { name: "Atlas" })).queryByRole("link", { name: /Sign in/ })).toBeNull();
  const news = within(slot.getByRole("region", { name: "News" }));
  expect(news.getByRole("link", { name: /Sign in/ })).toBeTruthy();
  expect(news.queryByRole("button", { name: "Disconnect" })).toBeNull();
});

test("the badge shows how many requests wait, and history links to their chats", async () => {
  const requests = [request, { ...request, id: "2", state: "done" as const }];
  const { slot } = await show({ requests });
  let waiting = 1;
  expect(slot.getByText("Waiting for you")).toBeTruthy();
  expect(slot.getByText("Completed")).toBeTruthy();
  expect(slot.getAllByText("Send the report")).toHaveLength(2);
  expect(slot.getAllByRole("link", { name: /Open chat/ })[0].getAttribute("href")).toContain("thr_1");
  const panel = (await loadPluginApp(() => import("../app"))).navPanels[0]!;
  const badge = renderSlot(
    { ...panel, component: () => <span>{panel.experimental_useBadge!()?.label ?? "None"}</span> },
    { subPath: "" },
    { rpc: { waiting: () => waiting } },
  );
  unmount.push(() => badge.lifecycle.unmount());
  expect(await badge.findByText("1 request waiting for you")).toBeTruthy();
  waiting = 0;
  await badge.behavior.experimental_invalidateRpc(null);
  expect(await badge.findByText("None")).toBeTruthy();
});

test("full access takes a second click, and the others don't", async () => {
  const { slot, fetch, button } = await show();
  const level = slot.getByRole("combobox", { name: "What asks you in Atlas" }) as HTMLSelectElement;
  expect(within(level).getAllByRole("option").map((option) => option.textContent)).toEqual(["Ask about everything", "Ask only about risky things", "Full access"]);
  fireEvent.change(level, { target: { value: "full" } });
  expect(slot.getByText(/Agents can send, spend and delete/)).toBeTruthy();
  fireEvent.click(button("Cancel"));
  expect(level.value).toBe("ask");
  expect(fetch).not.toHaveBeenCalled();

  fireEvent.change(level, { target: { value: "full" } });
  fetch.mockResolvedValueOnce(Response.json({ id: null }));
  fireEvent.click(button("Yes, full access"));
  await waitFor(() => expect(slot.queryByRole("button", { name: "Yes, full access" })).toBeNull());
  fetch.mockResolvedValueOnce(Response.json({ id: null }));
  fireEvent.change(level, { target: { value: "risky" } });
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(fetch.mock.calls.map((call) => JSON.parse(String(call[1].body)))).toEqual([
    { do: "access", app: "atlas", access: "full" },
    { do: "access", app: "atlas", access: "risky" },
  ]);
});

test.each<[PageApp["tools"], string]>([
  [{ total: 12, free: 12, inside: 0, asks: 0, off: 0 }, "all run freely"],
  [{ total: 12, free: 7, inside: 2, asks: 1, off: 2 }, "7 run freely, 2 depend on the action, 1 asks you, 2 are off"],
  [{ total: 12, free: 0, inside: 0, asks: 12, off: 0 }, "none run freely, 12 ask you"],
])("an app says how its tools are set", async (tools, text) => {
  const { slot } = await show({ apps: [{ ...atlas, tools }] });
  expect(slot.getByText(`· ${text}`)).toBeTruthy();
});

test("with full access, the same app in MCP is nothing to warn about", async () => {
  const { slot } = await show({ apps: [{ ...atlas, access: "full", alsoInMcp: true }] });
  expect(slot.queryByText(/where nothing asks you first/)).toBeNull();
});

test("one action inside a tool can be set by its name", async () => {
  const { slot, fetch, button } = await show({}, [{ ...tool, name: "X_MULTI_EXECUTE_TOOL", rule: "inside", choices: ["free", "inside", "asks", "off"], runsOthers: true }]);
  expect(within(await slot.findByRole("combobox", { name: "When X_MULTI_EXECUTE_TOOL asks you" })).getAllByRole("option").map((option) => option.textContent)).toEqual([
    "Runs freely",
    "Depends on the action",
    "Asks you",
    "Off",
  ]);
  fireEvent.click(slot.getByText("Set one action inside Atlas"));
  const name = slot.getByRole("textbox", { name: "Action name" });
  fireEvent.change(name, { target: { value: " GMAIL_SEND_EMAIL " } });
  fireEvent.change(slot.getByRole("combobox", { name: "What it does" }), { target: { value: "off" } });
  fetch.mockResolvedValueOnce(Response.json({ error: "Atlas has no tool or action named that." }, { status: 422 }));
  fireEvent.click(button("Save"));
  expect((await slot.findByRole("alert")).textContent).toContain("has no tool or action");
  fetch.mockResolvedValueOnce(Response.json({ id: null }));
  fireEvent.click(button("Save"));
  expect(await slot.findByText(/Saved GMAIL_SEND_EMAIL/)).toBeTruthy();
  expect(JSON.parse(String(fetch.mock.calls.at(-1)![1].body))).toEqual({ do: "rule", app: "atlas", tool: "GMAIL_SEND_EMAIL", choice: "off" });
});

test("search and approval filters work beyond the first page of 785 tools", async () => {
  const large = Array.from({ length: 783 }, (_, i) => ({ ...tool, name: "read_" + i }));
  const { slot, button } = await show({}, [
    ...large,
    { ...tool, name: "mail", summary: "Send report", rule: "asks" },
    { ...tool, name: "mail_delete", summary: "Delete report", rule: "off" },
  ]);
  await slot.findByText("Read 0");
  expect(slot.getAllByRole("listitem")).toHaveLength(25);
  fireEvent.click(button("Next"));
  expect(slot.getByText("Read 25")).toBeTruthy();
  fireEvent.change(slot.getByRole("searchbox"), { target: { value: "MAIL report" } });
  expect(slot.getAllByRole("listitem")).toHaveLength(2);
  fireEvent.click(button("Runs freely"));
  expect(slot.getByText(/No matching tools/)).toBeTruthy();
  fireEvent.click(button("Asks you"));
  expect(slot.getByText("Mail")).toBeTruthy();
  expect(slot.queryByText("Mail delete")).toBeNull();
  fireEvent.click(button("Off"));
  expect(slot.getByText("Mail delete")).toBeTruthy();
});

test("detail loads on demand, copies the exact command and keeps the previous rule on a failed change", async () => {
  const { slot, fetch } = await show({}, [tool]);
  const copy = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText: copy } });
  const name = await slot.findByText("Get reports");
  expect(slot.queryByText(detail.description)).toBeNull();
  fireEvent.click(name);
  expect(await slot.findByText(detail.description)).toBeTruthy();
  expect(slot.getByText(detail.input)).toBeTruthy();
  expect(slot.getByText(detail.command)).toBeTruthy();
  fireEvent.click(slot.getByRole("button", { name: "Copy command" }));
  expect(await slot.findByText("Copied")).toBeTruthy();
  expect(copy).toHaveBeenCalledWith(detail.command);
  fetch.mockRejectedValueOnce(new Error("Offline"));
  const rule = slot.getByRole("combobox", { name: `When ${tool.name} asks you` }) as HTMLSelectElement;
  fireEvent.change(rule, { target: { value: "asks" } });
  expect((await slot.findByRole("alert")).textContent).toContain("Offline");
  expect(rule.value).toBe("free");
  expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toEqual({
    do: "rule",
    app: "atlas",
    tool: tool.name,
    choice: "asks",
  });
});

test("parked tools do not count as used or make conversion the chat remedy", async () => {
  const { slot } = await show({ mcp: [connection] }, undefined, {
    ...clear,
    chats: [
      {
        threadId: "thr_17",
        title: "Forecast",
        cause: "conversation",
        burst: 6,
        compactions: 9,
        lastAt: 1,
        space: { limit: 167000, conversation: 140000, setup: 10000, mcp: 0, parked: 355866 },
      },
    ],
  });
  const header = within(slot.getByRole("banner"));
  expect(header.getByText("150,000")).toBeTruthy();
  expect(header.getByText(/355,866/)).toBeTruthy();
  expect(header.getByRole("link").getAttribute("href")).toContain("thr_17");
  expect(header.queryByRole("button")).toBeNull();
});

test("converts by BB id, allows app-reported lookups and restores access by app id", async () => {
  const { slot, fetch, data, button } = await show({ apps: [], mcp: [connection] });
  fetch.mockResolvedValueOnce(Response.json({ id: atlas.id }));
  fireEvent.click(button("Convert Atlas"));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  data.apps = [{ ...atlas, login: "bb", lookupsToAllow: 5 }];
  data.mcp = [];
  await slot.behavior.experimental_invalidateRpc(null);
  fireEvent.click(await slot.findByRole("button", { name: "Allow 5 lookups" }));
  await waitFor(() => expect((button("Undo conversion") as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button("Undo conversion"));
  await slot.findByText(/moved back/);
  expect(fetch.mock.calls.map((call) => JSON.parse(String(call[1].body)))).toEqual([
    { do: "convert", connection: "source" },
    { do: "allow-lookups", app: "atlas" },
    { do: "move-back", app: "atlas" },
  ]);
});

test("a failed conversion keeps the connection and offers retry", async () => {
  const { slot, fetch, button } = await show({ apps: [], mcp: [connection] });
  fetch.mockResolvedValueOnce(Response.json({ error: "No access" }, { status: 422 }));
  fireEvent.click(button("Convert Atlas"));
  expect((await slot.findByRole("alert")).textContent).toContain("No access");
  expect((button("Convert Atlas") as HTMLButtonElement).disabled).toBe(false);
  expect(slot.queryByRole("button", { name: "Undo conversion" })).toBeNull();
});

test("machine settings load only on request and show how to remove the original", async () => {
  const { slot, button, fetch } = await show({ mcp: [{ ...connection, advice: "checking", convert: null, size: null }] });
  expect(slot.inspection.rpcCalls.some((call) => call.method === "outside")).toBe(false);
  expect(slot.queryByRole("button", { name: /Convert Atlas/ })).toBeNull();
  fireEvent.click(button(/Check Claude/));
  expect(await slot.findByText("claude mcp remove atlas")).toBeTruthy();
  expect(fetch).not.toHaveBeenCalled();
});

test("only the five worst chats are drawn until the list is expanded", async () => {
  const chats = Array.from({ length: 19 }, (_, i) => ({
    threadId: `thr_${i}`,
    title: `Project ${i}`,
    burst: 6,
    compactions: 8,
    lastAt: 1,
    space: null,
    cause: "unknown" as const,
  }));
  const { slot, button } = await show({}, undefined, { ...clear, chatsChecked: 30, chats });
  expect(slot.getByText("Project 4")).toBeTruthy();
  expect(slot.queryByText("Project 5")).toBeNull();
  fireEvent.click(button("Show all 19"));
  expect(slot.getByText("Project 18")).toBeTruthy();
  fireEvent.click(button("Show worst 5"));
  expect(slot.queryByText("Project 18")).toBeNull();
});

test("pasted keys are masked, checked with a custom header and cleared on failure without losing the address", async () => {
  const { slot, fetch, button } = await show({ apps: [] });
  fireEvent.click(button("Another app"));
  expect(slot.inspection.rpcCalls.some((call) => call.method === "savedKeys")).toBe(false);
  fireEvent.change(slot.getByLabelText("App name"), { target: { value: "Demo" } });
  fireEvent.change(slot.getByLabelText("Address"), { target: { value: "https://demo.test/path" } });
  fireEvent.click(slot.getByRole("checkbox"));
  const input = slot.getByLabelText("App key") as HTMLInputElement;
  expect(input.type).toBe("password");
  expect(input.autocomplete).toBe("off");
  expect(slot.getByText("demo.test")).toBeTruthy();
  expect(slot.queryByText(/Env Catalog/)).toBeNull();
  fireEvent.change(input, { target: { value: "dummy" } });
  fireEvent.click(button(/different header/));
  fireEvent.change(slot.getByLabelText(/Header name/), { target: { value: "x-api-key" } });
  fetch.mockResolvedValueOnce(Response.json({ error: "Key rejected. Nothing was saved." }, { status: 422 }));
  fireEvent.click(button("Add app"));
  expect((await slot.findByRole("alert")).textContent).toContain("Key rejected");
  expect(input.value).toBe("");
  expect(slot.getByDisplayValue("Demo")).toBeTruthy();
  expect(slot.getByDisplayValue("https://demo.test/path")).toBeTruthy();
  expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toEqual({
    do: "add",
    name: "Demo",
    url: "https://demo.test/path",
    key: { value: "dummy", header: "x-api-key" },
  });
});

test("use a saved key by service name for a prefilled app in agent settings", async () => {
  const keys = Array.from({ length: 101 }, (_, i) => ({ name: "SAMPLE_" + i, service: "Demo " + i }));
  const { slot, fetch, button } = await show({}, undefined, clear, keys);
  fireEvent.click(button(/Check Claude/));
  fireEvent.click(await slot.findByRole("button", { name: "Add with key" }));
  expect(slot.getByDisplayValue("News")).toBeTruthy();
  expect(slot.getByDisplayValue("https://news.test")).toBeTruthy();
  fireEvent.click(await slot.findByRole("button", { name: /Use one from Env Catalog/ }));
  expect(slot.getByText(/spend money/)).toBeTruthy();
  fireEvent.change(slot.getByRole("searchbox"), { target: { value: "Demo 100" } });
  const entry = slot.getByRole("radio");
  fireEvent.click(entry);
  fireEvent.submit((entry as HTMLInputElement).form!);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toEqual({
    do: "add",
    name: "News",
    url: "https://news.test",
    key: { saved: "SAMPLE_100", header: null },
  });
});

test.each([
  { ...signedOut, needsKey: true },
  { ...atlas, login: "key" as const, problem: "Access expired", savedKey: "SAMPLE" },
  { ...atlas, login: "key" as const },
  signedOut,
])("add or replace an app key for $login, needsKey=$needsKey, problem=$problem", async (app) => {
  const { slot, button, fetch } = await show({ apps: [app] });
  if (app.login === "key") {
    if (!app.problem) fireEvent.click(button("Manage Atlas"));
    if (app.savedKey) expect(slot.getByText(/Key from Env Catalog: SAMPLE/)).toBeTruthy();
    fireEvent.click(button("Replace key"));
  } else {
    if (app.needsKey) expect(slot.queryByRole("link", { name: /Sign in/ })).toBeNull();
    fireEvent.click(button(app.needsKey ? "Add key" : "Use a key instead"));
  }
  const input = slot.getByLabelText("App key") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "dummy" } });
  fireEvent.click(button("Save key"));
  await slot.findByText(/Key updated/);
  expect(input.value).toBe("");
  expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toEqual({
    do: "set-key",
    app: "atlas",
    key: { value: "dummy", header: null },
  });
});

test("built-in apps have no key controls and recent usage hides examples", async () => {
  const { slot, button } = await show({
    apps: [
      { ...signedOut, builtIn: true, id: "news", name: "News" },
      { ...atlas, example: "Try this" },
    ],
    requests: [request],
  });
  fireEvent.click(button("Manage News"));
  expect(slot.queryByRole("button", { name: /key/i })).toBeNull();
  expect(slot.queryByText(/Try this/)).toBeNull();
});

test("sign-in results escape all supplied copy and do not allow script links", () => {
  const payload = '<img src="test" onerror="alert(1)">';
  const render = (href: string) =>
    new DOMParser().parseFromString(
      signInPage({
        tone: "good",
        title: payload,
        text: payload,
        example: payload,
        link: { label: payload, href },
      }),
      "text/html",
    );
  const doc = render('/plugins/home?a=1&b="two"');
  expect(doc.querySelector("img,script")).toBeNull();
  expect(doc.querySelector("h1")?.textContent).toBe(payload);
  expect(doc.querySelector("a")?.getAttribute("href")).toBe('/plugins/home?a=1&b="two"');
  expect(render("javascript:alert(1)").querySelector("a")).toBeNull();
});

test("first app stays ahead of chats in trouble and no tool costs appear", async () => {
  const { slot } = await show({ apps: [], mcp: [{ ...connection, why: "Uses 20,000 tokens." }] }, undefined, {
    ...clear,
    chats: [
      {
        threadId: "thr_2",
        title: "Quarterly plan",
        compactions: 8,
        burst: 4,
        lastAt: 1,
        cause: "conversation",
        space: { limit: 10000, conversation: 8000, parked: 100, mcp: 0, setup: 500 },
      },
    ],
  });
  expect(await slot.findByText("Quarterly plan")).toBeTruthy();
  expect(slot.queryByText(/\d tokens|MCP/i)).toBeNull();
  expect(slot.getAllByRole("heading")[0].textContent).toBe("Connect your first app");
});

test("a first lookup remains available on returning before any requests, even with no chats to check", async () => {
  const { slot } = await show({ apps: [{ ...atlas, example: "Check rankings." }] }, undefined, {
    ...clear,
    chatsChecked: 0,
  });
  expect(slot.getByRole("button", { name: "Draft in new chat" })).toBeTruthy();
  expect(slot.queryByText("No chats to check yet")).toBeNull();
});
