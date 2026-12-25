import { useEffect, useRef, useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { Button } from "@/components/ui/button";
import { SettingsSection } from "@/components/ui/settings-section";
import type { Overview, PastRequest } from "@/lib/contract";
import { AppRow } from "./apps";
import { AddForm, Connections } from "./connections";
import { useHealth } from "./data";
import { ReadStatus } from "./shared";
import { Chats, Verdict, fmt } from "./space";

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
        <p className="text-sm text-muted-foreground">No requests yet. When an agent asks for approval, you’ll see it here.</p>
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
  function onRemoved(name: string, undo: boolean) {
    setRemoved(undo ? `${name} moved back to BB connections.` : `${name} disconnected.`);
    setAdded(null);
  }
  return (
    <>
      <ReadStatus query={health} what="chat space" />
      {health.data && <Verdict health={health.data} data={data} review={() => connections.current?.focus()} />}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Your apps</h2>
          <Button variant="outline" size="sm" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            <Icon name={adding ? "X" : "Plus"} aria-hidden />
            {adding ? "Cancel" : "Add app"}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Agents use one command to find tools as needed. Only approved tools run without asking.
        </p>
        {adding && (
          <div className="rounded-lg border border-border bg-card p-4">
            <AddForm onAdded={onAdded} />
          </div>
        )}
        {removed && (
          <p role="status" tabIndex={-1} ref={result}>
            {removed}
          </p>
        )}
        {added && !data.apps.some((a) => a.id === added) && <p role="status">Updating apps…</p>}
        <div className="divide-y divide-border rounded-lg border border-border bg-card px-4">
          {!data.apps.length && (
            <p className="py-4 text-muted-foreground">No apps connected. Add an app or convert a BB connection below.</p>
          )}
          {data.apps.map((app) => (
            <AppRow key={app.id} app={app} added={added === app.id} onRemoved={onRemoved} />
          ))}
        </div>
      </section>
      <section
        tabIndex={-1}
        ref={connections}
        className="scroll-mt-5 space-y-3 rounded-lg outline-offset-4 focus-visible:outline-ring"
      >
        <Connections connections={data.mcp} onAdded={onAdded} />
      </section>
      {health.data && <Chats health={health.data} />}
      <Requests requests={data.requests} />
      <details className="group border-t border-border pt-4 pb-6 text-xs text-muted-foreground">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-sm font-medium text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <Icon name="ChevronRight" aria-hidden className="size-4 group-open:rotate-90" />
          How CLI Manager works
        </summary>
        <div className="mt-4 space-y-4 leading-relaxed">
          <section className="space-y-1">
            <h3 className="font-medium text-foreground">Commands</h3>
            <p>
              Agents read a short guide for <code>bb cli-manager</code> (about {fmt(data.guideTokens)} tokens). Tokens measure
              how much text fits in a chat. An agent can run <code>bb cli-manager find keywords</code> to look up a tool.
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
          <section className="space-y-1">
            <h3 className="font-medium text-foreground">Sign-in</h3>
            <p>
              When you convert an app, its login or key stays in BB. You don’t sign in again. BB lends CLI Manager a pass for
              one hour. The pass stays in memory and is never saved to disk.
            </p>
            <p>
              When you add an app directly, you sign in once on the app’s own page if needed. BB stores that login encrypted on
              your BB server.
            </p>
          </section>
          <section className="space-y-1">
            <h3 className="font-medium text-foreground">Approvals</h3>
            <p>
              New tools ask first. An approval card in the chat lets you allow a single request. To let a tool run freely in
              every chat, turn on its switch under View tools. Tools the app marks as making changes always ask.
            </p>
          </section>
        </div>
      </details>
    </>
  );
}
