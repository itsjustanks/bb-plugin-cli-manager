import { useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import type { ChatHealth, Health, Overview } from "@/lib/contract";

export const verdict = {
  conversation: "The conversation is filling the chat",
  setup: "Setup leaves less room for work",
  mcp: "Loaded tools are taking up chat space",
  unknown: "This chat keeps running out of space",
};

export const advice = {
  conversation: "Ask for a short handover, then continue in a new chat.",
  setup: "Review the instructions, skills and memory files loaded at the start of this chat.",
  mcp: "Check which apps load large tool lists. Convert the ones you need, or turn them off.",
  unknown: "The cause is unclear. Ask for a short handover before continuing in a new chat.",
};

export const fmt = (value: number) => value.toLocaleString();
export const numberOf = (value: number, noun: string) => `${fmt(value)} ${noun}${value === 1 ? "" : "s"}`;
type Space = NonNullable<ChatHealth["space"]>;

function parts(space: Space) {
  return [
    { name: "Conversation", value: space.conversation, color: "var(--timeline-accent)" },
    { name: "App tools", value: space.mcp, color: "var(--warning)" },
    { name: "Setup", value: space.setup, color: "var(--muted-foreground)" },
  ];
}

export function Breakdown({ space, compact = false }: { space: Space; compact?: boolean }) {
  const sections = parts(space);
  const used = sections.reduce((sum, item) => sum + item.value, 0);
  const total = Math.max(used, space.limit, 1);
  return (
    <figure className="min-w-0 space-y-2 text-xs tabular-nums">
      <figcaption className="flex flex-wrap justify-between gap-x-2 text-muted-foreground">
        <span>Last reading</span>
        <span>
          <strong className="font-medium text-foreground">{fmt(used)}</strong> of {fmt(space.limit)} tokens
        </span>
      </figcaption>
      <div aria-hidden className="flex h-3 overflow-hidden rounded-sm bg-muted">
        {sections.map(({ name, value, color }) => (
          <span key={name} style={{ width: `${(value / total) * 100}%`, backgroundColor: color }} />
        ))}
      </div>
      <dl className={compact ? "flex flex-wrap gap-x-4 gap-y-1" : "space-y-1.5 pt-1"}>
        {sections.map(({ name, value, color }) => (
          <div key={name} className="flex items-center justify-between gap-2">
            <dt className="inline-flex items-center gap-2 text-muted-foreground">
              <span className="size-2 rounded-sm" style={{ backgroundColor: color }} />
              {name}
            </dt>
            <dd className="font-medium">{fmt(value)}</dd>
          </div>
        ))}
      </dl>
      {space.parked > 0 && (
        <p className="text-muted-foreground">
          The agent kept another {fmt(space.parked)} tokens of tools out of the chat. They used no space.
        </p>
      )}
    </figure>
  );
}

export function Comparison({ data }: { data: Overview }) {
  const measured = data.apps.filter((a) => a.loadTokens !== null);
  if (!measured.length)
    return (
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">CLI Manager’s tools and guide</p>
        <p className="text-lg font-semibold tabular-nums">About {fmt(data.guideTokens)} tokens</p>
        <p className="text-xs text-muted-foreground">
          Once an app’s tools load, you can compare how much chat space they take with this.
        </p>
      </div>
    );
  const full = measured.reduce((sum, a) => sum + (a.loadTokens ?? 0), 0);
  const scale = Math.max(1, full, data.guideTokens);
  return (
    <figure className="space-y-3 text-xs tabular-nums">
      <figcaption className="text-muted-foreground">Estimated chat space in tokens</figcaption>
      {[
        { label: "If all tools loaded", value: full, color: "bg-muted-foreground/60" },
        { label: "CLI Manager’s tools and guide", value: data.guideTokens, color: "bg-[var(--success)]" },
      ].map(({ label, value, color }) => (
        <div key={label} className="space-y-1.5">
          <div className="flex justify-between gap-2">
            <span>{label}</span>
            <span className="font-medium">about {fmt(value)}</span>
          </div>
          <div aria-hidden className="h-2 rounded-sm bg-muted">
            <div
              className={`h-full rounded-sm ${color}`}
              style={{ width: `${(100 * value) / scale}%`, minWidth: value ? 3 : 0 }}
            />
          </div>
        </div>
      ))}
      {measured.length < data.apps.length && <p className="text-muted-foreground">Only measured apps are included.</p>}
    </figure>
  );
}

export function Verdict({
  health,
  data,
  review,
  secondary,
}: {
  health: Health;
  data: Overview;
  review?: () => void;
  secondary: boolean;
}) {
  const navigate = useBbNavigate();
  const Heading = secondary ? "h2" : "h1";
  const worst = health.chats[0];
  const candidate = data.mcp.find((item) => item.on && item.advice === "convert" && item.convert);
  const checked = health.chatsChecked;
  const heading = worst ? verdict[worst.cause] : "Chat space looks good";
  return (
    <header className="grid items-center gap-5 rounded-xl border border-border bg-card p-5 @min-[42rem]:grid-cols-[1.15fr_1fr] @min-[42rem]:gap-7 @min-[42rem]:p-6">
      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-2 font-medium">
            <span
              className="size-2 rounded-full"
              style={{ backgroundColor: worst ? "var(--warning)" : checked ? "var(--success)" : "var(--muted-foreground)" }}
            />
            Chat space
          </span>
          <span className="text-muted-foreground">
            · {numberOf(checked, "chat")} checked · Last {numberOf(health.days, "day")}
          </span>
        </div>
        <Heading className="text-balance text-2xl font-semibold leading-tight tracking-tight">{heading}</Heading>
        {worst ? (
          <>
            <p className="text-sm leading-relaxed text-muted-foreground">
              <strong className="font-medium text-foreground">{worst.title}</strong> summarised its history {worst.burst}{" "}
              times in 15 minutes. {advice[worst.cause]}
            </p>
            {worst.cause === "mcp" && review ? (
              <Button size="sm" onClick={() => review()}>
                Review connections <Icon name="ChevronDown" aria-hidden />
              </Button>
            ) : (
              <Button asChild size="sm">
                <a href={navigate.experimental_threadHref(worst.threadId)}>
                  Open chat <Icon name="ArrowUpRight" aria-hidden />
                </a>
              </Button>
            )}
          </>
        ) : (
          <>
            <p className="leading-relaxed text-muted-foreground">
              No chat had to summarise its history three times in 15 minutes.{" "}
              {candidate && `${candidate.name} could still take up space if its tools load together.`}
            </p>
            {candidate && review && (
              <Button size="sm" onClick={() => review()}>
                Review connections <Icon name="ChevronDown" aria-hidden />
              </Button>
            )}
          </>
        )}
      </div>
      <div className="min-w-0 border-t border-border pt-4 @min-[42rem]:border-l @min-[42rem]:border-t-0 @min-[42rem]:pl-6 @min-[42rem]:pt-0">
        {worst ? (
          worst.space ? (
            <Breakdown space={worst.space} />
          ) : (
            <p className="text-muted-foreground">The agent didn’t report what filled the chat.</p>
          )
        ) : (
          <Comparison data={data} />
        )}
      </div>
    </header>
  );
}

export function Chats({ health, first }: { health: Health; first: boolean }) {
  const navigate = useBbNavigate();
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? health.chats : health.chats.slice(0, 5);
  if (!health.chats.length) return null;
  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold">
        Chats that keep running out of space{" "}
        <span className="ml-1 text-sm font-normal text-muted-foreground">{health.chats.length}</span>
      </h2>
      <div className="divide-y divide-border rounded-lg border border-border bg-card px-4">
        {visible.map((chat) => (
          <details key={chat.threadId} className="group py-3">
            <summary className="flex cursor-pointer list-none items-center gap-3 rounded-sm outline-offset-4 focus-visible:outline-ring">
              <Icon name="ChevronRight" aria-hidden className="size-4 shrink-0 text-muted-foreground group-open:rotate-90" />
              <div className="min-w-0 flex-1">
                <span className="block truncate font-medium">{chat.title}</span>
                <span className="text-xs text-muted-foreground">
                  {chat.cause === "unknown" ? "Cause unclear" : verdict[chat.cause]}
                </span>
              </div>
              <span className="shrink-0 text-right text-xs">
                <strong className="block font-medium">{chat.burst} times</strong>
                <span className="text-muted-foreground">in 15 min</span>
              </span>
            </summary>
            <div className="mt-3 space-y-3 border-t border-border pt-3">
              {!first &&
                (chat.space ? (
                  <Breakdown space={chat.space} compact />
                ) : (
                  <p className="text-muted-foreground">No space reading available.</p>
                ))}
              <p>{advice[chat.cause]}</p>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  History shortened {chat.compactions} times. Last on{" "}
                  {new Date(chat.lastAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}.
                </span>
                <Button variant="outline" size="sm" asChild>
                  <a href={navigate.experimental_threadHref(chat.threadId)}>
                    Open chat <Icon name="ArrowUpRight" aria-hidden />
                  </a>
                </Button>
              </div>
            </div>
          </details>
        ))}
        {health.chats.length > 5 && (
          <div className="py-2">
            <Button
              className="w-full"
              size="sm"
              variant="ghost"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? "Show worst 5" : `Show all ${fmt(health.chats.length)}`}
              <Icon name="ChevronDown" className={expanded ? "rotate-180" : ""} aria-hidden />
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
