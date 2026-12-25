// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { rpcContract, type TokenUse, type UseSummary } from "../lib/contract";
import { tokenUse, total } from "./token-use";

const unmount: (() => void)[] = [];
afterEach(() => {
  for (const close of unmount.splice(0)) close();
});

async function page({
  subPath = "tokens",
  search = "",
  data = tokenUse,
  use = total,
  read = () => data,
}: { subPath?: string; search?: string; data?: TokenUse; use?: UseSummary | null; read?: () => TokenUse } = {}) {
  const plugin = await loadPluginApp(() => import("../app"));
  const slot = renderSlot(
    plugin.navPanels[0]!,
    { subPath, experimental_search: search },
    {
      experimental_rpcContract: rpcContract,
      rpc: { tokenUse: read, chatTokenUse: () => ({ reading: data.reading, use }) },
    },
  );
  unmount.push(() => slot.lifecycle.unmount());
  return slot;
}

test("Apps links to Tokens without starting a token read", async () => {
  const plugin = await loadPluginApp(() => import("../app"));
  const slot = renderSlot(plugin.navPanels[0]!, { subPath: "" }, { rpc: { overview: () => new Promise(() => {}) } });
  unmount.push(() => slot.lifecycle.unmount());
  fireEvent.click(slot.getByRole("button", { name: "Tokens" }));
  expect(slot.inspection.navigateCalls).toContainEqual({
    method: "toPluginPanel",
    path: "home",
    options: { subPath: "tokens" },
  });
  expect(slot.inspection.rpcCalls.map((call) => call.method)).toEqual(["overview"]);
});

test("the answer and every group come before item and chat details", async () => {
  const slot = await page();
  const answer = await slot.findByRole("heading", { name: /Conversation used the most tokens/ });
  expect(answer.textContent).toContain(Math.round((total.groups[0].tokens * 100) / total.tokens) + "%");
  expect(slot.getByText(/repeat reads/i)).toBeTruthy();
  const chart = within(slot.getByLabelText("Tokens by group"));
  for (const label of ["Conversation", "Instructions", "Commands", "Skills", "Tools", "Connectors", "Unexplained"]) {
    expect(chart.getByText(label)).toBeTruthy();
  }
  expect(slot.getByText(/Couldn’t read Old laptop/).textContent).toContain("isn’t connected");
  expect(slot.getByText(/Another 208 chats/)).toBeTruthy();
  expect(slot.queryByRole("button", { name: /Outside BB/ })).toBeNull();
  expect(slot.inspection.rpcCalls).toEqual([{ method: "tokenUse", input: { days: 7 } }]);
  fireEvent.click(slot.getByRole("button", { name: "Apps" }));
  expect(slot.inspection.navigateCalls).toContainEqual({ method: "toPluginPanel", path: "home" });
});

test("the repeat share is calculated from the report", async () => {
  const slot = await page({ data: { ...tokenUse, total: { ...total, cached: total.tokens * 0.98 } } });
  expect(await slot.findByText(/98% of these tokens were repeat reads/)).toBeTruthy();
});

test("a repeat count above the total cannot produce an impossible percentage", async () => {
  const slot = await page({ data: { ...tokenUse, total: { ...total, cached: total.tokens * 1.05 } } });
  expect((await slot.findByText(/Repeat reads usually/)).textContent).not.toContain("105%");
});

test("unused totals cover even skills outside the list, and description costs stay separate", async () => {
  const slot = await page();
  const table = within(await slot.findByRole("table", { name: "Skills in tokens" }));
  expect(slot.getByText(/213 unused · 188M/)).toBeTruthy();
  expect(slot.getByText(/Switch off unused skills/)).toBeTruthy();
  expect(table.getByRole("row", { name: /release-checks 295 uses 1.1M 15.3M 16.4M/ })).toBeTruthy();
  fireEvent.click(slot.getByRole("button", { name: "Show unused" }));
  expect(table.queryByText("release-checks")).toBeNull();
  expect(table.getByRole("row", { name: /image-search Unused 2.6M 0/ })).toBeTruthy();
  expect(slot.getByText(/Showing 2 of 213/)).toBeTruthy();
  fireEvent.click(slot.getByRole("button", { name: "Connectors" }));
  expect(slot.getByRole("row", { name: /Notion/ })).toBeTruthy();
  expect(slot.getByText(/Convert or switch off/)).toBeTruthy();
  fireEvent.click(slot.getByRole("button", { name: "Tools" }));
  expect(slot.getByRole("row", { name: /WebSearch/ })).toBeTruthy();
  fireEvent.click(slot.getByRole("button", { name: "Commands" }));
  expect(slot.getByRole("row", { name: /sed 12,966 uses/ })).toBeTruthy();
  expect(slot.queryByText("Description")).toBeNull();
  fireEvent.click(slot.getByRole("button", { name: "Instructions" }));
  expect(slot.getByRole("row", { name: /AGENTS.md 940M/ })).toBeTruthy();
  expect(slot.queryByText("Unused")).toBeNull();
});

test("the range lives in the URL and follows a chat link", async () => {
  const week = await page();
  await week.findByText(/Conversation used/);
  fireEvent.click(week.getByRole("button", { name: "30 days" }));
  expect(week.inspection.navigateCalls).toContainEqual({
    method: "toPluginPanel",
    path: "home",
    options: { subPath: "tokens", experimental_search: "days=30" },
  });
  week.lifecycle.unmount();
  const month = await page({ search: "?days=30", data: { ...tokenUse, days: 30 } });
  fireEvent.click(await month.findByRole("button", { name: /Weekly report/ }));
  expect(month.inspection.rpcCalls).toEqual([{ method: "tokenUse", input: { days: 30 } }]);
  expect(month.inspection.navigateCalls).toContainEqual({
    method: "toPluginPanel",
    path: "home",
    options: { subPath: "tokens/thr_2", experimental_search: "days=30" },
  });
});

test("a deep link reads only that chat and labels its fixed 30-day period", async () => {
  const slot = await page({ subPath: "tokens/thr_%32" });
  await slot.findByText(/Conversation used/);
  expect(slot.inspection.rpcCalls).toEqual([{ method: "chatTokenUse", input: { threadId: "thr_2" } }]);
  expect(slot.getByText("Last 30 days")).toBeTruthy();
  expect(slot.queryByText(/Chats that used/)).toBeNull();
  fireEvent.click(slot.getByRole("button", { name: "All chats" }));
  expect(slot.inspection.navigateCalls).toContainEqual({
    method: "toPluginPanel",
    path: "home",
    options: { subPath: "tokens" },
  });
});

test.each([total, null])("partial records show progress without claiming to be empty", async (summary) => {
  const slot = await page({
    data: { ...tokenUse, reading: { done: false, part: 0.47 }, total: summary, chats: [], moreChats: null },
  });
  const progress = await slot.findByRole("progressbar");
  expect(progress.getAttribute("value")).toBe("47");
  expect(slot.queryByText(/No token records/)).toBeNull();
  expect(!!slot.queryByText(/Conversation used/)).toBe(!!summary);
});

test("no records across all chats", async () => {
  const slot = await page({ data: { ...tokenUse, total: null, chats: [], moreChats: null, problems: [] } });
  expect(await slot.findByText("No token records found")).toBeTruthy();
  expect(slot.queryByRole("table")).toBeNull();
});

test("a chat without records explains which agents report", async () => {
  const slot = await page({ subPath: "tokens/thr_4", use: null });
  expect(await slot.findByText(/Only Claude and Codex/)).toBeTruthy();
});

test("a failed read can be retried", async () => {
  const read = vi
    .fn(() => tokenUse)
    .mockImplementationOnce(() => {
      throw new Error("Offline");
    });
  const slot = await page({ read });
  expect((await slot.findByRole("alert")).textContent).toContain("Couldn't load token use");
  fireEvent.click(slot.getByRole("button", { name: "Try again" }));
  expect(await slot.findByText(/Conversation used/)).toBeTruthy();
});

test.each([false, true])("the sidebar reads token use only for a visible section (visible %s)", async (visible) => {
  const plugin = await loadPluginApp(() => import("../app"));
  const chatTokenUse = vi.fn(() => ({ reading: tokenUse.reading, use: total }));
  const slot = renderSlot(
    plugin.threadInfoSections[0]! as never,
    { threadId: "thr_1", projectId: "p1", environment: null } as never,
    {
      rpc: {
        apps: () => ({ apps: [] }),
        chat: () => (visible ? { threadId: "thr_1", cause: "unknown", burst: 3, space: null } : null),
        chatTokenUse,
      },
    } as never,
  );
  unmount.push(() => slot.lifecycle.unmount());
  if (!visible) {
    await waitFor(() => expect(slot.queryByText("Manage")).toBeNull());
    expect(chatTokenUse).not.toHaveBeenCalled();
    return;
  }
  fireEvent.click(await slot.findByRole("button", { name: /tokens.*Conversation/ }));
  expect(slot.inspection.navigateCalls).toContainEqual({
    method: "toPluginPanel",
    path: "home",
    options: { subPath: "tokens/thr_1" },
  });
});
