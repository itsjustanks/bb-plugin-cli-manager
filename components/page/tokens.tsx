import { useState } from "react";
import { experimental_useThread, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { SettingsSection } from "@/components/ui/settings-section";
import type { TokenUse, UseSummary } from "@/lib/contract";
import { useChatTokenUse, useTokenUse } from "./data";
import { ReadStatus } from "./shared";
import { fmt, numberOf } from "./space";
import { amount, groupNames, TokenDetails } from "./token-details";

type Days = 7 | 30;

function route(days: Days, threadId?: string) {
  return {
    subPath: threadId ? `tokens/${threadId}` : "tokens",
    ...(days === 30 ? { experimental_search: "days=30" } : {}),
  };
}

export function Period({ days }: { days: Days }) {
  const navigate = useBbNavigate();
  return (
    <div role="group" aria-label="Time period" className="flex gap-0.5">
      {([7, 30] as const).map((n) => (
        <Button
          key={n}
          variant="ghost"
          size="sm"
          className="px-2 text-muted-foreground aria-pressed:text-foreground"
          aria-pressed={days === n}
          onClick={() => navigate.toPluginPanel("home", route(n))}
        >
          {n} days
        </Button>
      ))}
    </div>
  );
}

export function TokenPage({ threadId, days }: { threadId: string | null; days: Days }) {
  return threadId ? <OneChat threadId={threadId} days={days} /> : <AllChats days={days} />;
}

function OneChat({ threadId, days }: { threadId: string; days: Days }) {
  const navigate = useBbNavigate();
  const { thread } = experimental_useThread(threadId);
  const query = useChatTokenUse(threadId);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Button
          variant="ghost"
          size="sm"
          className="-ml-3 text-muted-foreground"
          onClick={() => navigate.toPluginPanel("home", route(days))}
        >
          <Icon name="ArrowRight" className="rotate-180" aria-hidden /> All chats
        </Button>
        <a
          href={navigate.experimental_threadHref(threadId)}
          className="order-last min-w-0 basis-full rounded-sm font-medium @min-[32rem]:order-none @min-[32rem]:flex-1 underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {thread?.title || thread?.titleFallback || "Open chat"}{" "}
          <Icon name="ArrowUpRight" className="inline size-3.5" aria-hidden />
        </a>
        <span className="text-xs text-muted-foreground">Last 30 days</span>
      </div>
      <ReadStatus query={query} what="token use" />
      {query.data && <Report reading={query.data.reading} use={query.data.use} single />}
    </>
  );
}

function AllChats({ days }: { days: Days }) {
  const query = useTokenUse(days);
  const data = query.data;
  return (
    <>
      <ReadStatus query={query} what="token use" />
      {data && (
        <>
          <Report use={data.total} reading={data.reading} problems={data.problems} />
          {!!data.chats.length && <TopChats data={data} days={days} />}
        </>
      )}
    </>
  );
}

function Report({
  use,
  reading,
  problems = [],
  single,
}: {
  use: UseSummary | null;
  reading: TokenUse["reading"];
  problems?: TokenUse["problems"];
  single?: boolean;
}) {
  const progress = Math.min(99, Math.round(100 * reading.part));
  return (
    <>
      {!reading.done && (
        <div role="status" className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          Reading records · {progress}%
          <progress
            aria-label="Records read"
            className="h-1.5 min-w-16 flex-1 accent-[var(--timeline-accent)]"
            value={progress}
            max={100}
          />
          {use && "Showing what’s ready so far."}
        </div>
      )}
      {use?.tokens ? (
        <Overview use={use} />
      ) : (
        reading.done && (
          <div className="space-y-2 rounded-lg border border-border bg-card p-5">
            <h1 className="text-lg font-semibold">{single ? "No records for this chat" : "No token records found"}</h1>
            <p className="text-muted-foreground">
              Only Claude and Codex report token use.
              {single
                ? " There are no readings for this chat in the last 30 days."
                : " Try a different period or check back after your next chat."}
            </p>
          </div>
        )
      )}
      {!!problems.length && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {problems.map(({ machine, text }) => (
            <li key={machine} className="flex items-start gap-2">
              <Icon name="AlertTriangle" aria-hidden className="size-4 shrink-0 text-[var(--warning)]" />
              <span>
                Couldn’t read {machine}. {text}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!!use?.tokens && <TokenDetails groups={use.groups} />}
    </>
  );
}

function percent(part: number, total: number) {
  const share = total ? (part * 100) / total : 0;
  if (share > 0 && share < 0.1) return "<0.1%";
  if (share >= 99.5 && share < 100) return ">99%";
  return `${Number(share.toFixed(share < 10 ? 1 : 0))}%`;
}

const longAmount = new Intl.NumberFormat("en", { notation: "compact", compactDisplay: "long", maximumSignificantDigits: 3 });

function Overview({ use }: { use: UseSummary }) {
  const top = use.groups[0];
  return (
    <header className="grid items-center gap-5 rounded-xl border border-border bg-card p-4 @min-[42rem]:grid-cols-[1fr_1.25fr] @min-[42rem]:gap-8 @min-[42rem]:p-6">
      <div className="space-y-3">
        <h1 className="text-xl font-semibold tracking-tight text-balance">
          {top && top.id !== "unknown"
            ? `${groupNames[top.id]} used the most tokens (${percent(top.tokens, use.tokens)}).`
            : "The largest share of tokens couldn’t be traced."}
        </h1>
        <p>
          Agents read <strong className="font-semibold">{longAmount.format(use.tokens)} tokens</strong> over{" "}
          {numberOf(use.steps, "step")}.
        </p>
        <p className="text-muted-foreground">
          Each step counts the chat again.{" "}
          {use.cached >= 0 && use.cached <= use.tokens
            ? `${percent(use.cached, use.tokens)} of these tokens were repeat reads, which usually cost much less.`
            : "Repeat reads usually cost much less."}
        </p>
        <p className="text-xs text-muted-foreground">The total is exact. How it splits is a close estimate.</p>
      </div>
      <dl aria-label="Tokens by group" className="space-y-3 text-xs tabular-nums">
        {use.groups.map(({ id, tokens }) => (
          <div key={id} className="flex items-center gap-2">
            <dt className="w-21 shrink-0">{groupNames[id]}</dt>
            <dd className="flex min-w-0 flex-1 items-center gap-2">
              <span aria-hidden className="h-2 flex-1 overflow-hidden rounded-sm bg-muted">
                <span
                  className="block h-full rounded-sm bg-[var(--timeline-accent)]"
                  style={{ width: `${(tokens * 100) / (top.tokens || 1)}%`, minWidth: tokens ? 2 : 0 }}
                />
              </span>
              <span className="w-14 text-right font-medium">{amount(tokens)}</span>
              <span className="w-11 text-right text-muted-foreground">{percent(tokens, use.tokens)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </header>
  );
}

function TopChats({ data, days }: { data: TokenUse; days: Days }) {
  const navigate = useBbNavigate();
  const [all, setAll] = useState(false);
  return (
    <SettingsSection title="Chats that used the most tokens">
      <ul className="divide-y divide-border">
        {data.chats.slice(0, all ? undefined : 5).map((chat) => {
          const { threadId, groups } = chat;
          const row = (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{chat.title}</span>
                <span className="text-xs text-muted-foreground">
                  {chat.agents.join(", ")} · {numberOf(chat.steps, "step")}
                  {groups[0] && ` · ${groupNames[groups[0].id]} ${percent(groups[0].tokens, chat.tokens)}`}
                </span>
              </span>
              <span className="text-xs font-medium tabular-nums">
                {amount(chat.tokens)}
                <span className="sr-only"> tokens</span>
              </span>
            </>
          );
          return (
            <li key={threadId ?? "outside"} className="py-3 first:pt-0 last:pb-0">
              {threadId ? (
                <button
                  className="flex w-full items-center gap-3 rounded-sm text-left hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => navigate.toPluginPanel("home", route(days, threadId))}
                >
                  {row}
                  <Icon name="ChevronRight" className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                </button>
              ) : (
                <div className="flex items-center gap-3 pr-7">{row}</div>
              )}
            </li>
          );
        })}
      </ul>
      {data.chats.length > 5 && (
        <Button variant="ghost" size="sm" className="mt-2" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${fmt(data.chats.length)} listed chats`}
        </Button>
      )}
      {data.moreChats && (
        <p className="mt-3 text-xs text-muted-foreground">
          Another {numberOf(data.moreChats.count, "chat")} used {amount(data.moreChats.tokens)} tokens in total.
        </p>
      )}
    </SettingsSection>
  );
}
