// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { fireEvent } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { ChatHealth, ThreadApp } from "../lib/contract";

afterEach(() => vi.unstubAllGlobals());

const atlas: ThreadApp = {
  id: "searchatlas",
  name: "Search Atlas",
  host: "mcp.searchatlas.com",
  tools: 785,
  needsKey: false,
  on: true,
  signInUrl: "https://bb.test/sign-in?app=searchatlas",
};

async function show(
  place: "card" | "info",
  app: ThreadApp,
  setOn = vi.fn((_change: unknown) => null),
  issue: ChatHealth | null = null,
) {
  let current = app;
  vi.stubGlobal("fetch", async (_url: string, { body }: { body: string }) => {
    const change = JSON.parse(body) as { on: boolean };
    setOn(change);
    current = { ...current, on: change.on };
    return Response.json({ id: null });
  });
  const plugin = await loadPluginApp(() => import("../app"));
  const slot = renderSlot(
    (place === "card" ? plugin.threadContextItems[0]!.card! : plugin.threadInfoSections[0]!) as never,
    { threadId: "thr_1", projectId: "p1", environment: null } as never,
    {
      rpc: {
        chat: () => issue,
        apps: () => ({ apps: [current] }),
      },
    } as never,
  );
  await slot.findByText("Search Atlas");
  return { slot, setOn };
}

test.each(["card", "info"] as const)("the %s section shows each app and switches it off for this chat", async (place) => {
  const { slot, setOn } = await show(place, atlas);
  expect(slot.getByText("785 tools")).toBeTruthy();
  const toggle = slot.getByRole("switch", { name: "Use Search Atlas in this chat" });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  fireEvent.click(toggle);
  await vi.waitFor(() => expect(setOn).toHaveBeenCalledWith({ do: "use-in-chat", threadId: "thr_1", app: "searchatlas", on: false }));
  await vi.waitFor(() => expect(slot.getByRole("switch").getAttribute("aria-checked")).toBe("false"));
  expect(slot.queryByText("785 tools")).toBeNull();
  slot.lifecycle.unmount();
});

test("an app that needs a sign-in links to it", async () => {
  const { slot } = await show("card", { ...atlas, tools: null });
  const link = slot.getByRole("link", { name: "Sign in to Search Atlas" });
  expect(link.getAttribute("href")).toBe(atlas.signInUrl);
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  slot.lifecycle.unmount();
});

test("an app that needs a key doesn't offer a sign-in that can't work", async () => {
  const { slot } = await show("card", { ...atlas, tools: null, needsKey: true });
  expect(slot.getByRole("button", { name: "Add a key for Search Atlas" })).toBeTruthy();
  expect(slot.queryByRole("link", { name: /Sign in/ })).toBeNull();
  slot.lifecycle.unmount();
});

test("a switch that fails goes back and says so", async () => {
  const refuse = vi.fn(() => {
    throw new Error("no");
  });
  const { slot } = await show("card", atlas, refuse as never);
  fireEvent.click(slot.getByRole("switch"));
  expect((await slot.findByRole("alert")).textContent).toContain("Try again");
  expect(slot.getByRole("switch").getAttribute("aria-checked")).toBe("true");
  slot.lifecycle.unmount();
});

test.each(["card", "info"] as const)("a chat with repeated summaries can open the manager from %s", async (place) => {
  const { slot } = await show(place, atlas, undefined, {
    threadId: "thr_1",
    title: "Campaign",
    burst: 6,
    compactions: 7,
    lastAt: 1,
    cause: "mcp",
    space: { mcp: 25000, conversation: 120000, setup: 3000, limit: 167000, parked: 8000 },
  });
  fireEvent.click(await slot.findByRole("button", { name: "Review connections" }));
  expect(slot.inspection.navigateCalls).toContainEqual({ method: "toPluginPanel", path: "home" });
  expect(slot.getByText(/6 times/)).toBeTruthy();
  expect(slot.getByRole("switch").getAttribute("aria-checked")).toBe("true");
  slot.lifecycle.unmount();
});
