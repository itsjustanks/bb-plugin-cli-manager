// The card that asks the user before an agent does something they want to be
// asked about, such as spending credits, contacting people or changing ads.
import { useId, useState } from "react";
import { definePluginApp, experimental_THREAD_INFO_SECTION_GROUPS as SECTION_GROUPS } from "@get-bb/plugin-sdk/app";
import type { PluginPendingInteractionProps } from "@get-bb/plugin-sdk/app";
import { ChatCount } from "@/components/chat-count";
import { ManagerPage, useWaitingBadge } from "@/components/page";
import { ThreadApps } from "@/components/thread-apps";
import { Button } from "@/components/ui/button";
import type { CardPayload } from "./lib/approvals";

const CODE_URL = "/api/v1/plugins/cli-manager/http/approval-code";

/** Only this card can get the code, and the server runs nothing without it. */
async function approvalCode(requestId: string): Promise<string> {
  const response = await fetch(CODE_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ requestId }),
  });
  const body = (await response.json().catch(() => ({}))) as { code?: string; error?: string };
  if (!body.code) throw new Error(body.error ?? `BB answered ${response.status}.`);
  return body.code;
}

function ApprovalCard({ interaction, submit, cancel }: PluginPendingInteractionProps) {
  const { requestId, heading, reason, why, target, action, input, description, always } = interaction.payload as CardPayload;
  const alwaysId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function answer(send: () => Promise<unknown>, problem: string) {
    setBusy(true);
    setError(null);
    try {
      await send();
      return true;
    } catch (cause) {
      setError(`${problem} ${cause instanceof Error ? cause.message : String(cause)}`);
      setBusy(false);
      return false;
    }
  }
  async function approve(forGood: boolean) {
    let code = "";
    if (!(await answer(async () => (code = await approvalCode(requestId)), "Nothing was run."))) return;
    // Once the answer is on its way, a lost reply doesn't mean it didn't arrive.
    await answer(async () => submit({ decision: "approve", code, ...(forGood ? { always: true } : {}) }), `BB didn't confirm your answer, so it may have run. Check request ${requestId} on the CLI Manager page.`);
  }

  return (
    <section aria-label="CLI Manager approval" className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 text-sm text-foreground">
      <header className="flex flex-col gap-1">
        <h2 className="break-words font-medium">{heading}</h2>
        <p className="text-muted-foreground">{reason}.</p>
      </header>

      <div>
        <h3 className="text-xs text-muted-foreground">The agent says</h3>
        <p className="whitespace-pre-wrap break-words">{why}</p>
      </div>

      <div>
        <h3 className="text-xs text-muted-foreground">Exactly what will run</h3>
        <p className="break-words text-xs text-muted-foreground">{target}</p>
        <p className="break-all font-mono text-xs">{action}</p>
        {input !== "{}" && (
          <pre tabIndex={0} aria-label="Input" className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-2 font-mono text-xs">
            {input}
          </pre>
        )}
      </div>

      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">More about this</summary>
        <p className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words text-xs">{description}</p>
      </details>

      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => void approve(false)}
        >
          Approve once
        </Button>
        {always && (
          <Button size="sm" variant="outline" disabled={busy} aria-describedby={alwaysId} onClick={() => void approve(true)}>
            Always allow
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void answer(async () => cancel(), "BB didn't get your answer.")}>
          Don't run
        </Button>
      </div>
      {always && (
        <p id={alwaysId} className="text-xs text-muted-foreground">
          Always allow runs it now and lets every agent use <span className="break-all font-mono">{always}</span> without asking, with any input.
        </p>
      )}
    </section>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "home", title: "CLI Manager", icon: "Terminal", path: "home",
    component: ManagerPage, experimental_useBadge: useWaitingBadge,
  });
  app.slots.pendingInteraction({ id: "approval", component: ApprovalCard });
  app.composer.customize({ id: "tokens", scopes: ["thread"], banners: [{ id: "count", chrome: "bare", component: ChatCount }] });
  // Next to BB's own MCP connections, in the card beside the chat and in the Info tab.
  const place = { id: "apps", group: SECTION_GROUPS.related, order: 31 };
  app.slots.experimental_threadContextItem({
    ...place,
    title: "CLI Manager",
    card: { section: ({ threadId }) => <ThreadApps threadId={threadId} place="card" /> },
  });
  app.slots.experimental_threadInfoSection({
    ...place,
    component: ({ threadId }) => <ThreadApps threadId={threadId} place="info" />,
  });
});
