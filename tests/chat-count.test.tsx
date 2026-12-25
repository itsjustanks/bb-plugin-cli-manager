// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { act, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { rpcContract, type UseSummary } from "../lib/contract";
import { total } from "./token-use";

const row = () => document.querySelector<HTMLElement>("[data-follow-up-composer-footer]")!;
const drawRow = () => {
  const made = document.createElement("div");
  made.setAttribute("data-follow-up-composer-footer", "");
  made.innerHTML = '<div>Project</div><div><button>Full Access</button><button aria-label="Context window 13% used"></button></div>';
  document.body.append(made);
};
const order = () => Array.from(row().lastElementChild!.children).map((part) => part.getAttribute("aria-label") ?? part.textContent);

let unmount = () => {};
beforeEach(() => {
  document.body.setAttribute("data-app-composer", "");
  drawRow();
});
afterEach(() => {
  unmount();
  document.body.innerHTML = "";
});

async function box({ use = total as UseSummary | null, done = true, settings = {} as Record<string, boolean> } = {}) {
  const plugin = await loadPluginApp(() => import("../app"));
  const { scopes, banners } = plugin.composerCustomizations[0]!;
  expect(scopes).toEqual(["thread"]);
  const chatTokenUse = vi.fn((_input: unknown) => ({ reading: { done, part: done ? 1 : 0.5 }, use }));
  const slot = renderSlot(banners![0]! as never, {} as never, {
    context: { threadId: "thr_1", projectId: "p1" },
    settings,
    experimental_rpcContract: rpcContract,
    rpc: { chatTokenUse },
  } as never);
  unmount = () => slot.lifecycle.unmount();
  return { slot, chatTokenUse };
}

test("the count sits before the context circle, and a click shows what used the tokens", async () => {
  const { slot, chatTokenUse } = await box();
  const count = await within(row()).findByRole("button", { name: /tokens used in this chat/ });
  expect(order()).toEqual(["Full Access", expect.stringMatching(/^[\d.]+[KMB]tokens/), "Context window 13% used"]);
  expect(chatTokenUse).toHaveBeenCalledWith({ threadId: "thr_1" });
  fireEvent.click(count);
  const card = within(await slot.findByRole("dialog", { name: "What used the tokens" }));
  expect(card.getByText("Conversation")).toBeTruthy();
  expect(card.getByText(/last 30 days/)).toBeTruthy();
  fireEvent.click(card.getByRole("button", { name: "See the details" }));
  expect(slot.inspection.navigateCalls).toContainEqual({ method: "toPluginPanel", path: "home", options: { subPath: "tokens/thr_1" } });
  await waitFor(() => expect(slot.queryByRole("dialog")).toBeNull());
});

test("it comes back when BB draws the row again, reads nothing while the row is hidden, and leaves with the box", async () => {
  row().remove();
  const { chatTokenUse } = await box();
  await act(async () => {});
  expect(chatTokenUse).not.toHaveBeenCalled();
  act(drawRow);
  await waitFor(() => expect(order()).toHaveLength(3));
  row().remove();
  act(drawRow);
  await waitFor(() => expect(order()).toHaveLength(3));
  unmount();
  unmount = () => {};
  expect(order()).toHaveLength(2);
});

test("it stays where it is when another plugin sits next to the circle too", async () => {
  await box();
  await within(row()).findByRole("button", { name: /tokens used/ });
  const other = document.createElement("span");
  other.textContent = "Burn";
  act(() => row().lastElementChild!.insertBefore(other, row().lastElementChild!.lastElementChild));
  await act(async () => {});
  expect(order()).toEqual(["Full Access", expect.stringContaining("tokens"), "Burn", "Context window 13% used"]);
});

test.each([
  ["while the records are still being read", { done: false }],
  ["for an agent that doesn't report tokens", { use: null }],
])("there is no count %s", async (_, state) => {
  const { chatTokenUse } = await box(state);
  await waitFor(() => expect(chatTokenUse).toHaveBeenCalled());
  await act(async () => {});
  expect(within(row()).queryByRole("button", { name: /tokens/ })).toBeNull();
});

test("the setting takes it away", async () => {
  const { chatTokenUse } = await box({ settings: { tokenCount: false } });
  await act(async () => {});
  expect(order()).toHaveLength(2);
  expect(chatTokenUse).not.toHaveBeenCalled();
});
