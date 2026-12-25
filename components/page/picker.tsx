import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import type { DirectoryApp, Overview } from "@/lib/contract";
import { AppForm, type OnAdded } from "./app-form";
import { AppName } from "./apps";

const initialCount = 8;

export function Picker({ data, onAdded, review }: { data: Overview; onAdded: OnAdded; review: (host: string) => void }) {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [custom, setCustom] = useState(false);
  const [pending, setPending] = useState("");
  const term = query.trim().toLowerCase();
  const matches = data.directory.filter((item) => item.name.toLowerCase().includes(term));
  // From two letters on, so "sla" already answers for Slack.
  const restricted =
    term.length > 1 && !matches.length && data.approvedOnly.find((name) => name.toLowerCase().startsWith(term));
  const visible = expanded ? matches : matches.slice(0, initialCount);
  const noMatch = term && !matches.length;
  const form = custom || (noMatch && !restricted);
  function row(item: DirectoryApp) {
    return (
      <li
        key={item.id}
        className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-3 @min-[46rem]:p-4"
      >
        <div className="min-w-0">
          <AppName name={item.name} host={item.about} />
          {item.inBb && <p className="mt-1 pl-12 text-xs text-muted-foreground">Already in BB. Review conversion below.</p>}
          {pending === item.id && (
            <p role="status" className="mt-1 pl-12 text-xs font-medium">
              Go to the other tab to finish signing in.
            </p>
          )}
        </div>
        {item.inBb ? (
          <Button size="sm" variant="outline" onClick={() => review(item.host)}>
            Review <span className="sr-only">conversion for {item.name}</span>
            <Icon name="ChevronDown" aria-hidden />
          </Button>
        ) : (
          <Button asChild size="sm" variant="outline" className="max-md:pointer-coarse:h-11">
            <a
              href={item.signInUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Connect ${item.name} (opens in a new tab)`}
              onClick={() => setPending(item.id)}
            >
              Connect <Icon name="ArrowUpRight" aria-hidden />
            </a>
          </Button>
        )}
      </li>
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1 basis-44">
          <Icon
            name="Search"
            className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            ref={search}
            className="pl-9"
            type="search"
            aria-label="Search apps"
            placeholder="Search apps"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setExpanded(false);
              setCustom(false);
            }}
          />
        </label>
        <Button
          variant="outline"
          onClick={() => {
            if (form) {
              setQuery("");
              search.current?.focus();
            }
            setCustom(!form);
          }}
        >
          <Icon name={form ? "X" : "Plus"} aria-hidden />
          {form ? "Back to apps" : "Another app"}
        </Button>
      </div>
      {restricted ? (
        <p role="status" className="rounded-lg border border-border bg-card p-4 leading-relaxed text-muted-foreground">
          <strong className="font-medium text-foreground">{restricted}</strong> only lets in apps it has approved. You can’t
          sign in to {restricted} here.{" "}
          {form ? (
            "Use your key below."
          ) : (
            <>
              Have a key?{" "}
              <button
                className="cursor-pointer rounded-sm font-medium text-foreground underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setCustom(true)}
              >
                Use it here
              </button>
              .
            </>
          )}
        </p>
      ) : noMatch ? (
        <p role="status" className="text-muted-foreground">
          No matching apps. You can add one with its address.
        </p>
      ) : null}
      {form ? (
        <AppForm key={query} requireKey={!!restricted} initialName={restricted || query.trim()} onAdded={onAdded} />
      ) : (
        <>
          {!!visible.length && <ul className="grid gap-2.5 @min-[42rem]:grid-cols-2">{visible.map(row)}</ul>}
          {matches.length > initialCount && (
            <Button
              variant="ghost"
              className="w-full text-muted-foreground"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? "Show fewer" : `Show all ${matches.length} apps`}
              <Icon name="ChevronDown" className={expanded ? "rotate-180" : ""} aria-hidden />
            </Button>
          )}
        </>
      )}
    </div>
  );
}
