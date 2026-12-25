import { useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { SettingsSection } from "@/components/ui/settings-section";
import type { Overview, PastRequest } from "@/lib/contract";
import { AddApps, AppRow } from "./apps";

function Introduction({ apps, guideTokens }: Overview) {
  const known = apps.filter((app) => app.loadTokens !== null);
  const total = known.reduce((sum, app) => sum + (app.loadTokens ?? 0), 0);
  const peak = Math.max(total, guideTokens, 1);
  const full = known.length === apps.length;
  return (
    <header className="space-y-4">
      <div className="space-y-2">
        <h1 className="text-balance text-2xl font-semibold tracking-tight">One command for all your apps</h1>
        <p className="max-w-prose text-muted-foreground">
          Apps share their tools with agents through MCP. One app can have hundreds, and a chat may load them all before it
          starts. CLI Manager turns your apps into one command, <code className="text-foreground">bb cli-manager</code>, so
          agents look up only the tool they need.
        </p>
      </div>
      {known.length ? (
        <figure className="space-y-3 rounded-lg border border-border bg-card px-4 py-3.5">
          {[
            { label: full ? "Every tool loaded" : "Known tools loaded", value: total, color: "bg-muted-foreground/50" },
            { label: "With CLI Manager", value: guideTokens, color: "bg-foreground" },
          ].map(({ label, value, color }) => (
            <div
              key={label}
              className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 text-xs @min-[32rem]:grid-cols-[8rem_1fr_9rem]"
            >
              <span className="font-medium">{label}</span>
              <span
                aria-hidden
                className="col-span-2 row-start-2 h-2 rounded-full bg-muted @min-[32rem]:col-span-1 @min-[32rem]:col-start-2 @min-[32rem]:row-start-1"
              >
                <span
                  className={`block h-full rounded-full ${color}`}
                  style={{ width: `${(value / peak) * 100}%`, minWidth: value ? 3 : 0 }}
                />
              </span>
              <span className="text-right tabular-nums text-muted-foreground">
                about <strong className="font-semibold text-foreground">{value.toLocaleString()}</strong> tokens
              </span>
            </div>
          ))}
          <figcaption className="text-xs text-muted-foreground">
            Chat space used before the work starts. Tokens are how AI models measure text.
            {!full && " This comparison only includes apps whose tools have loaded."}
          </figcaption>
        </figure>
      ) : (
        <p className="text-sm text-muted-foreground">
          CLI Manager’s guide takes about {guideTokens.toLocaleString()} tokens of chat space.{" "}
          {apps.length
            ? "Once a tool list loads, you’ll see the comparison here."
            : "Connect an app to compare it with the full tool list."}
        </p>
      )}
    </header>
  );
}

const steps = [
  { text: "You connect an app once. It works in every chat." },
  { text: "An agent searches for the tool it needs.", command: "bb cli-manager find keywords" },
  {
    text: "Reviewed lookups run at once. Anything else shows you a card first.",
    command: "bb cli-manager run …",
  },
];

const choices = [
  {
    name: "CLI Manager",
    text: "Best for apps with many tools, or ones that can spend money, contact people or change something.",
  },
  {
    name: "BB’s MCP connections",
    text: "Best for apps with a few tools, ones that need a key, or ones for a single project. Agents use these without a card.",
  },
];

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
  const [added, setAdded] = useState<string | null>(null);
  return (
    <>
      <Introduction {...data} />
      <section className="space-y-3">
        <h2 className="font-semibold">How it works</h2>
        <ol className="grid gap-3 @min-[38rem]:grid-cols-3">
          {steps.map(({ text, command }, index) => (
            <li className="flex items-start gap-2.5" key={text}>
              <span
                aria-hidden
                className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium"
              >
                {index + 1}
              </span>
              <div className="min-w-0 space-y-1.5">
                <p>{text}</p>
                {command && <code className="inline-block rounded bg-muted px-1.5 py-0.5 text-xs">{command}</code>}
              </div>
            </li>
          ))}
        </ol>
      </section>
      <SettingsSection title="Your apps">
        {!data.apps.length && <p className="text-muted-foreground">No apps connected. Add one below to get started.</p>}
        <div className="divide-y divide-border">
          {data.apps.map((app) => (
            <AppRow key={app.id} app={app} added={added === app.id} />
          ))}
        </div>
      </SettingsSection>
      <AddApps connections={data.mcp} onAdded={setAdded} />
      <section className="space-y-3">
        <h2 className="font-semibold">CLI Manager or MCP connections?</h2>
        <dl className="grid gap-3 @min-[38rem]:grid-cols-2">
          {choices.map(({ name, text }) => (
            <div key={name} className="space-y-1">
              <dt className="font-medium">{name}</dt>
              <dd className="text-muted-foreground">{text}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold">Commands your agents already have</h2>
        <p className="text-xs text-muted-foreground">Agents use these directly, without an approval card from CLI Manager.</p>
        {data.commands.length ? (
          <ul className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-muted-foreground">
            {data.commands.map(({ name, command }) => (
              <li key={command}>
                {name} <code className="ml-1 rounded bg-muted px-1 py-0.5 text-foreground">{command}</code>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No commands found.</p>
        )}
      </section>
      <Requests requests={data.requests} />
    </>
  );
}
