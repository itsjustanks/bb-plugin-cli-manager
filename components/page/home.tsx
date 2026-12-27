import { useEffect, useRef, useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { Button } from "@/components/ui/button";
import { SettingsSection } from "@/components/ui/settings-section";
import type { Overview, PastRequest } from "@/lib/contract";
import { AppRow } from "./apps";
import { AgentSettings, Connections } from "./connections";
import { Picker } from "./picker";
import { useHealth } from "./data";
import { ReadStatus } from "./shared";
import { Chats, Comparison, Verdict, fmt } from "./space";

const outcomes: Record<PastRequest["state"], string> = {
  waiting: "Waiting for you",
  running: "Running",
  done: "Completed",
  failed: "Failed",
  "not-run": "Didn’t run",
  unknown: "Outcome unknown",
};

function Requests({ requests }: Pick<Overview, "requests">) {
  const navigate = useBbNavigate();
  return (
    <SettingsSection title="Recent requests">
      {!requests.length && (
        <p className="text-sm text-muted-foreground">
          No requests yet. When an agent asks for approval, you’ll see it here.
        </p>
      )}
      <ul className="divide-y divide-border">
        {requests.map((request) => {
          const time = new Date(request.createdAt);
          return (
            <li key={request.id} className="space-y-1.5 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 font-medium">
                <span>
                  {request.appName} · <code className="text-xs">{request.tool}</code>
                </span>
                <span className="text-xs">{outcomes[request.state]}</span>
              </div>
              <p className="whitespace-pre-wrap text-muted-foreground">{request.why || "The agent gave no reason."}</p>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <time className="text-muted-foreground" dateTime={time.toISOString()}>
                  {time.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                </time>
                <a
                  className="inline-flex items-center gap-1 rounded-sm underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  href={navigate.experimental_threadHref(request.threadId)}
                >
                  Open chat <span className="sr-only">for {request.tool}</span>
                  <Icon name="ArrowUpRight" className="size-3.5" aria-hidden />
                </a>
              </div>
            </li>
          );
        })}
      </ul>
    </SettingsSection>
  );
}

export function Home({ data }: { data: Overview }) {
  const health = useHealth();
  const first = !data.apps.length;
  const hasConnections = data.hasBbConnections && !!data.mcp.length;
  const previous = useRef(data.apps);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const [removed, setRemoved] = useState("");
  const connections = useRef<HTMLElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (removed) result.current?.focus();
  }, [removed]);
  function onAdded(id: string | null) {
    setAdded(id);
    setAdding(false);
    setRemoved("");
  }
  // A directory sign-in finishes in another tab. The overview update is the confirmation.
  useEffect(() => {
    const known = new Set(previous.current.map((app) => app.id));
    const newApp = data.apps.find((app) => !known.has(app.id));
    previous.current = data.apps;
    if (newApp) onAdded(newApp.id);
  }, [data.apps]);

  function review(host?: string) {
    const section = connections.current;
    const row = Array.from(section?.querySelectorAll<HTMLElement>("[data-host]") ?? []).find(
      (el) => el.dataset.host === host,
    );
    const group = row?.closest("details");
    if (group) group.open = true;
    (row ?? section)?.focus();
  }
  function onRemoved(name: string, undo: boolean) {
    setRemoved(undo ? `${name} moved back to BB connections.` : `${name} disconnected.`);
    setAdded(null);
  }
  const appsFirst = added !== null || health.data?.chatsChecked === 0 || data.apps.some((app) => app.needsKey);
  const report = !first && health.data?.chatsChecked !== 0 && (
    <>
      <ReadStatus query={health} what="chat space" />
      {health.data && (
        <Verdict secondary={appsFirst} health={health.data} data={data} review={hasConnections ? review : undefined} />
      )}
    </>
  );
  return (
    <>
      {!appsFirst && report}
      <section className={first ? "space-y-5" : "space-y-3"}>
        {first ? (
          <header className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight">Connect your first app</h1>
            <p className="leading-relaxed text-muted-foreground">
              Your agents can then use it in any chat. A new app asks you first, and you can change that per app.
            </p>
          </header>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              {appsFirst ? (
                <h1 className="text-2xl font-semibold tracking-tight">Your apps</h1>
              ) : (
                <h2 className="text-base font-semibold">Your apps</h2>
              )}
              <Button variant="outline" size="sm" aria-expanded={adding} onClick={() => setAdding(!adding)}>
                <Icon name={adding ? "X" : "Plus"} aria-hidden />
                {adding ? "Cancel" : "Add app"}
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">Pick what asks you first in each app.</p>
          </>
        )}
        {(first || adding) && <Picker data={data} onAdded={onAdded} review={review} />}
        {removed && (
          <p role="status" tabIndex={-1} ref={result}>
            {removed}
          </p>
        )}
        {added && !data.apps.some((a) => a.id === added) && <p role="status">Updating apps…</p>}
        {!first && (
          <div className="divide-y divide-border rounded-lg border border-border bg-card">
            {data.apps.map((app) => (
              <AppRow
                key={app.id}
                app={app}
                added={added === app.id}
                tried={data.requests.some((request) => request.appName === app.name)}
                onRemoved={onRemoved}
              />
            ))}
          </div>
        )}
      </section>
      {appsFirst && report}
      {hasConnections && (
        <section
          tabIndex={-1}
          ref={connections}
          className="scroll-mt-5 space-y-3 rounded-lg outline-offset-4 focus-visible:outline-ring"
        >
          <Connections first={first} connections={data.mcp} onAdded={onAdded} />
        </section>
      )}
      {!first && <AgentSettings onAdded={onAdded} />}
      {health.data && <Chats health={health.data} first={first} />}
      {(!!data.requests.length || (!first && !appsFirst)) && <Requests requests={data.requests} />}
      <details className="group border-t border-border pt-4 pb-6 text-xs text-muted-foreground">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-sm font-medium text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <Icon name="ChevronRight" aria-hidden className="size-4 group-open:rotate-90" />
          How CLI Manager works
        </summary>
        <div className="mt-4 space-y-4 leading-relaxed">
          {first ? (
            <AgentSettings onAdded={onAdded} />
          ) : (
            <>
              {health.data?.chatsChecked === 0 && <Comparison data={data} />}
              <section className="space-y-1">
                <h3 className="font-medium text-foreground">Commands</h3>
                <p>
                  Agents get two small tools: one looks up what an app can do, the other runs a short script that does the
                  whole job. With the guide they read when they need it, that takes about {fmt(data.guideTokens)} tokens.
                  Tokens measure how much text fits in a chat. In a shell, <code>bb cli-manager</code> does the same.
                </p>
                <p>
                  The script runs in a sealed box with no files, internet or keys. Lookups you allowed run at once.
                  Everything else goes on one card that lists each action, and nothing on it runs until you approve it.
                </p>
                {!!data.commands.length && (
                  <>
                    <p className="mt-3">Agents use these commands directly, without a CLI Manager approval card.</p>
                    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                      {data.commands.map((item) => (
                        <li key={item.command}>
                          {item.name} <code className="text-foreground">{item.command}</code>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
            </>
          )}
          <section className="space-y-1">
            <h3 className="font-medium text-foreground">Sign-in</h3>
            {data.hasBbConnections && (
              <p>
                When you convert an app, its login or key stays in BB. You don’t sign in again. BB lends CLI Manager a pass
                for one hour. The pass stays in memory and is never saved to disk.
              </p>
            )}
            <p>
              When you add an app directly, you sign in once on the app’s own page if needed. BB stores that login encrypted
              on your BB server.
            </p>
          </section>
          <section className="space-y-1">
            <h3 className="font-medium text-foreground">Approvals</h3>
            <p>
              For each app you pick what asks you: everything, only risky things, or nothing. View tools lets you set a
              single tool to run freely, ask you, or be off. A card in the chat lets you approve one request, or always
              allow it.
            </p>
          </section>
        </div>
      </details>
    </>
  );
}
