// @vitest-environment jsdom
import { loadPluginApp, renderSlot } from "@get-bb/plugin-sdk/testing/app";
import { fireEvent } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

const payload = {
  requestId: "abcd1234",
  heading: "Run this in Search Atlas?",
  target: "Search Atlas · mcp.searchatlas.com",
  action: "ppc_set_remote_status",
  reason: "May change ads or ad settings",
  why: "Pauses the winter campaign.",
  description: "Pause or enable ONE campaign.",
  input: '{\n  "campaign": 7\n}',
  always: "",
};

async function show(answer: { status: number; body: object }, more: Partial<typeof payload> = {}) {
  const fetched = vi.fn(async () => new Response(JSON.stringify(answer.body), { status: answer.status }));
  vi.stubGlobal("fetch", fetched);
  const app = await loadPluginApp(() => import("../app"));
  const submit = vi.fn(async () => {});
  const cancel = vi.fn(async () => {});
  const interaction = { id: "i1", threadId: "thr_1", title: "Search Atlas", payload: { ...payload, ...more }, createdAt: 0, expiresAt: 1 };
  const slot = renderSlot(app.pendingInteractions[0]!, { interaction, submit, cancel } as never, {});
  return { slot, submit, cancel, fetched };
}

test("Approve once fetches the code and submits it", async () => {
  const { slot, submit, fetched } = await show({ status: 200, body: { code: "secret" } });
  expect(slot.getByText(/"campaign": 7/)).toBeTruthy();
  for (const text of [payload.why, payload.heading, payload.target, payload.action]) expect(slot.getByText(text)).toBeTruthy();
  fireEvent.click(slot.getByRole("button", { name: "Approve once" }));
  await vi.waitFor(() => expect(submit).toHaveBeenCalledWith({ decision: "approve", code: "secret" }));
  expect(fetched).toHaveBeenCalledTimes(1);
  slot.lifecycle.unmount();
});

test("Always allow says what it frees, and is only there when the card can name it", async () => {
  const { slot, submit } = await show({ status: 200, body: { code: "secret" } }, { always: "GMAIL_SEND_EMAIL" });
  expect(slot.getByText(/lets every agent use/).textContent).toContain("GMAIL_SEND_EMAIL");
  fireEvent.click(slot.getByRole("button", { name: "Always allow" }));
  await vi.waitFor(() => expect(submit).toHaveBeenCalledWith({ decision: "approve", code: "secret", always: true }));
  slot.lifecycle.unmount();
  const other = await show({ status: 200, body: { code: "secret" } });
  expect(other.slot.queryByRole("button", { name: "Always allow" })).toBeNull();
  other.slot.lifecycle.unmount();
});

test("a refused code is explained and submits nothing", async () => {
  const { slot, submit } = await show({ status: 403, body: { error: "Only the card in BB can approve this." } });
  fireEvent.click(slot.getByRole("button", { name: "Approve once" }));
  expect((await slot.findByRole("alert")).textContent).toContain("Nothing was run. Only the card in BB");
  expect(submit).not.toHaveBeenCalled();
  slot.lifecycle.unmount();
});

test("a lost reply after approving doesn't claim that nothing ran", async () => {
  const { slot, submit } = await show({ status: 200, body: { code: "secret" } });
  submit.mockRejectedValueOnce(new Error("Connection lost."));
  fireEvent.click(slot.getByRole("button", { name: "Approve once" }));
  const said = (await slot.findByRole("alert")).textContent;
  expect(said).toContain("it may have run. Check request abcd1234");
  expect(said).not.toContain("Nothing was run");
  slot.lifecycle.unmount();
});

test("Don't run cancels without asking for a code", async () => {
  const { slot, cancel, fetched } = await show({ status: 200, body: {} });
  fireEvent.click(slot.getByRole("button", { name: "Don't run" }));
  await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
  expect(fetched).not.toHaveBeenCalled();
  slot.lifecycle.unmount();
});
