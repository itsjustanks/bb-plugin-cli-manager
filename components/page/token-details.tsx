import { useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { SettingsSection } from "@/components/ui/settings-section";
import type { UseGroup, UseSummary } from "@/lib/contract";
import { fmt, numberOf } from "./space";

type Group = UseGroup["id"];
const FIRST = 12;
export const groupNames = {
  skills: "Skills",
  apps: "Connectors",
  tools: "Tools",
  work: "Commands",
  setup: "Instructions",
  talk: "Conversation",
  unknown: "Unexplained",
} satisfies Record<Group, string>;

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumSignificantDigits: 3 });
export const amount = (n: number) => compact.format(n);
const long = new Intl.NumberFormat("en", { notation: "compact", compactDisplay: "long", maximumSignificantDigits: 3 });
export const longAmount = (n: number) => long.format(n);

export function percent(part: number, total: number) {
  const share = total ? (part * 100) / total : 0;
  if (share > 0 && share < 0.1) return "<0.1%";
  if (share >= 99.5 && share < 100) return ">99%";
  return `${Number(share.toFixed(share < 10 ? 1 : 0))}%`;
}

export const repeatReads = (use: UseSummary) =>
  use.cached >= 0 && use.cached <= use.tokens
    ? `${percent(use.cached, use.tokens)} of these tokens were repeat reads, which usually cost much less.`
    : "Repeat reads usually cost much less.";

export function GroupBars({ use }: { use: UseSummary }) {
  return (
    <dl aria-label="Tokens by group" className="space-y-3 text-xs tabular-nums">
      {use.groups.map(({ id, tokens }) => (
        <div key={id} className="flex items-center gap-2">
          <dt className="w-21 shrink-0">{groupNames[id]}</dt>
          <dd className="flex min-w-0 flex-1 items-center gap-2">
            <span aria-hidden className="h-2 flex-1 overflow-hidden rounded-sm bg-muted">
              <span
                className="block h-full rounded-sm bg-[var(--timeline-accent)]"
                style={{ width: `${(tokens * 100) / (use.groups[0]?.tokens || 1)}%`, minWidth: tokens ? 2 : 0 }}
              />
            </span>
            <span className="w-14 text-right font-medium">{amount(tokens)}</span>
            <span className="w-11 text-right text-muted-foreground">{percent(tokens, use.tokens)}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function TokenDetails({ groups }: { groups: UseGroup[] }) {
  const [selected, setSelected] = useState<Group>();
  const available = (Object.keys(groupNames) as Group[]).flatMap((id) => groups.filter((g) => g.id === id));
  const group = available.find((g) => g.id === selected) ?? available[0];
  if (!group) return null;
  return (
    <SettingsSection title="Token use by item" bodyClassName="space-y-4">
      <div role="group" aria-label="Choose a group" className="-mx-1 flex flex-wrap gap-1">
        {available.map(({ id }) => (
          <Button
            key={id}
            size="sm"
            variant="ghost"
            aria-pressed={id === group.id}
            className="px-2 text-muted-foreground aria-pressed:font-semibold aria-pressed:text-foreground"
            onClick={() => setSelected(id)}
          >
            {groupNames[id]}
          </Button>
        ))}
      </div>
      <Items key={group.id} group={group} />
    </SettingsSection>
  );
}

function Items({ group }: { group: UseGroup }) {
  const navigate = useBbNavigate();
  const [unused, setUnused] = useState(false);
  const [all, setAll] = useState(false);
  const { id, items, idle, more } = group;
  const described = id === "skills" || id === "apps" || id === "tools";
  const uses = described || id === "work";
  const hasIdle = idle !== null && idle.count > 0;
  const filtering = unused && hasIdle;
  const rows = items.filter((item) => !filtering || item.uses === 0).sort((a, b) => b.loaded + b.used - (a.loaded + a.used));
  const scale = Math.max(1, ...items.map((item) => Math.max(item.loaded, item.used)));
  const label = groupNames[id];
  return (
    <>
      {described && (
        <div className="space-y-2 text-xs">
          <p className="text-muted-foreground">
            Agents read descriptions at every step, even for {label.toLowerCase()} they never use.
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-1">
              {hasIdle && (
                <p className="font-medium">
                  {fmt(idle.count)} unused · {amount(idle.tokens)} tokens in descriptions
                </p>
              )}
              {id === "skills" && <p>Switch off unused skills in BB’s settings.</p>}
              {id === "apps" && (
                <p>
                  Convert or switch off connectors on the{" "}
                  <button
                    className="rounded-sm underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => navigate.toPluginPanel("home")}
                  >
                    Apps page
                  </button>
                  .
                </p>
              )}
            </div>
            {hasIdle && (
              <Button size="sm" variant="outline" aria-pressed={unused} onClick={() => setUnused(!unused)}>
                {filtering ? "Show all" : "Show unused"}
              </Button>
            )}
          </div>
        </div>
      )}
      {id === "work" && <p className="text-xs text-muted-foreground">Includes the files each command read.</p>}
      {id === "unknown" && (
        <p className="text-xs text-muted-foreground">The records don’t say what these tokens were for.</p>
      )}
      {rows.length > 0 ? (
        <table className="w-full table-fixed text-right text-xs tabular-nums">
          <caption className="sr-only">{label} in tokens</caption>
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="pb-2 text-left font-normal">
                {label}
              </th>
              {described && (
                <th scope="col" className="w-20 pb-2 font-normal @min-[32rem]:w-1/5">
                  Description
                </th>
              )}
              <th scope="col" className={described ? "w-17 pb-2 font-normal @min-[32rem]:w-1/5" : "w-1/3 pb-2 font-normal"}>
                {described ? "When used" : "Tokens"}
              </th>
              {described && (
                <th scope="col" className="hidden w-1/6 pb-2 font-normal @min-[32rem]:table-cell">
                  Total
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, all ? undefined : FIRST).map(({ name, uses: count, loaded, used }) => (
              <tr key={name} className="border-t border-border">
                <th scope="row" className="py-2 pr-2 text-left font-medium">
                  {name}{" "}
                  {uses && (
                    <span className="block font-normal text-muted-foreground @min-[32rem]:ml-2 @min-[32rem]:inline">
                      {count ? numberOf(count, "use") : "Unused"}
                    </span>
                  )}
                </th>
                {described && <Count value={loaded} scale={scale} />}
                <Count value={used} scale={scale} />
                {described && <td className="hidden font-medium @min-[32rem]:table-cell">{amount(loaded + used)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        id !== "unknown" && (
          <p className="text-xs">
            No {filtering ? "unused " : ""}
            {label.toLowerCase()} among the items listed.
          </p>
        )
      )}
      {rows.length > FIRST && (
        <Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${fmt(rows.length)}`}
        </Button>
      )}
      {more && (
        <p className="text-xs text-muted-foreground">
          {filtering && idle
            ? `Only the largest items are named. Showing ${fmt(rows.length)} of ${fmt(idle.count)} unused.`
            : `${numberOf(more.count, "other item")} used ${amount(more.tokens)} tokens in total.`}
        </p>
      )}
    </>
  );
}

// Use one scale for both columns so the two costs are directly comparable.
function Count({ value, scale }: { value: number; scale: number }) {
  return (
    <td>
      <div className="flex items-center justify-end gap-2">
        <span aria-hidden className="ml-5 hidden h-1.5 flex-1 overflow-hidden rounded-sm bg-muted @min-[38rem]:block">
          <span
            className="block h-full rounded-sm bg-[var(--timeline-accent)]"
            style={{ width: `${(100 * value) / scale}%`, minWidth: value ? 2 : 0 }}
          />
        </span>
        <span className="w-12">{amount(value)}</span>
      </div>
    </td>
  );
}
