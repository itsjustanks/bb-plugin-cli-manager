// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { CHANGE_URL } from "../lib/change";
import type { Overview, PageApp, PageTool, PastRequest } from "../lib/contract";

const atlas: PageApp = {
  name: "Atlas",
  id: "atlas",
  host: "atlas.test",
  url: "https://atlas.test/mcp",
  signInUrl: "https://bb.test/sign-in?app=atlas",
  alsoInMcp: false,
  problem: null,
  builtIn: false,
  tools: { total: 785, free: 300 },
  loadTokens: 58000,
};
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
const tool: PageTool = { name: "get_reports", rule: "free", summary: "List campaign reports" };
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

async function show(overrides: Partial<Overview> = {}, tools?: PageTool[]) {
  const data: Overview = {
    knowsAddress: true,
    apps: [atlas],
    guideTokens: 717,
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
      rpc: { overview: () => data, tools: () => ({ tools }), tool: () => detail },
    },
  );
  unmount.push(() => slot.lifecycle.unmount());
  await slot.findByRole("heading", { name: tools ? "Atlas tools" : "Your apps" });
  return { slot, data, fetch, button: (name: string | RegExp) => slot.getByRole("button", { name }) };
}

test("empty page explains why to connect an app without inventing a comparison", async () => {
  const { slot } = await show({ apps: [] });
  expect(slot.getByText(/No apps connected/)).toBeTruthy();
  expect(slot.getByText(/about 717 tokens/)).toBeTruthy();
  expect(slot.queryByText("Every tool loaded")).toBeNull();
  expect(slot.getByText(/No requests yet/)).toBeTruthy();
});

test("known costs add up and a missing tool list offers sign-in in a new tab", async () => {
  const { slot, button } = await show({
    apps: [atlas, { ...atlas, id: "other", name: "Other", loadTokens: 2100 }, { ...signedOut, id: "news", name: "News" }],
  });
  expect(slot.getByText((60100).toLocaleString())).toBeTruthy();
  expect(slot.getByText(/only includes apps/)).toBeTruthy();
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
    mcp: [{ ...atlas, name: "Broker", problem: "This connection uses a key." }],
  });
  expect(slot.getByRole("alert").textContent).toBe("App unavailable");
  expect(slot.queryByText("Needs sign-in")).toBeNull();
  expect(slot.getByText(/uses a key/)).toBeTruthy();
  expect(slot.getByText("1 connection can’t be added yet")).toBeTruthy();
  expect(slot.queryByRole("button", { name: "Add Broker" })).toBeNull();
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
  const { slot, data, fetch, button } = await show({ apps: [], mcp: [atlas] });
  fetch.mockResolvedValueOnce(Response.json({ id: "atlas" }));
  if (source === "form") {
    fireEvent.change(slot.getByLabelText("App name"), { target: { value: atlas.name } });
    const url = slot.getByLabelText("MCP address") as HTMLInputElement;
    fireEvent.change(url, { target: { value: "http://atlas.test" } });
    expect(url.checkValidity()).toBe(false);
    fireEvent.change(url, { target: { value: atlas.url } });
    fireEvent.click(button("Add app"));
  } else {
    fireEvent.click(button("Add Atlas"));
  }
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      CHANGE_URL,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ do: "add", name: atlas.name, url: atlas.url }),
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

test("a locked tool has no switch and explains why", async () => {
  const { slot } = await show({}, [{ ...tool, rule: "locked" }]);
  expect(await slot.findByText("Always asks")).toBeTruthy();
  expect(slot.getByText(/marks locked tools as changing something/)).toBeTruthy();
  expect(slot.queryByRole("switch")).toBeNull();
});

test("search and approval filters work beyond the first page of 785 tools", async () => {
  const large = Array.from({ length: 783 }, (_, i) => ({ ...tool, name: "read_" + i }));
  const { slot, button } = await show({}, [
    ...large,
    { ...tool, name: "mail", summary: "Send report", rule: "asks" },
    { ...tool, name: "mail_delete", summary: "Delete report", rule: "locked" },
  ]);
  await slot.findByText("read_0");
  expect(slot.getAllByRole("listitem")).toHaveLength(25);
  fireEvent.click(button("Next"));
  expect(slot.getByText("read_25")).toBeTruthy();
  fireEvent.change(slot.getByRole("searchbox"), { target: { value: "MAIL report" } });
  expect(slot.getAllByRole("listitem")).toHaveLength(2);
  fireEvent.click(button("Runs freely"));
  expect(slot.getByText(/No matching tools/)).toBeTruthy();
  fireEvent.click(button("Asks you"));
  expect(slot.getByText("mail_delete")).toBeTruthy();
  expect(slot.getByText("mail")).toBeTruthy();
});

test("detail loads on demand, copies the exact command and keeps the previous rule on a failed change", async () => {
  const { slot, fetch } = await show({}, [tool]);
  const copy = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText: copy } });
  const name = await slot.findByText(tool.name);
  expect(slot.queryByText(detail.description)).toBeNull();
  fireEvent.click(name);
  expect(await slot.findByText(detail.description)).toBeTruthy();
  expect(slot.getByText(detail.input)).toBeTruthy();
  expect(slot.getByText(detail.command)).toBeTruthy();
  fireEvent.click(slot.getByRole("button", { name: "Copy command" }));
  expect(await slot.findByText("Copied")).toBeTruthy();
  expect(copy).toHaveBeenCalledWith(detail.command);
  fetch.mockRejectedValueOnce(new Error("Offline"));
  const toggle = slot.getByRole("switch");
  fireEvent.click(toggle);
  expect((await slot.findByRole("alert")).textContent).toContain("Offline");
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toEqual({ do: "rule", app: "atlas", tool: tool.name, free: false });
});
