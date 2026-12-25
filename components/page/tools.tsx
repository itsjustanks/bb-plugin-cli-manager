import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Lookups } from "./apps";
import { fmt } from "./space";
import type { PageApp, PageTool } from "@/lib/contract";
import { useTool, useTools } from "./data";
import { CopyCommand, ReadStatus, SignIn, useChange } from "./shared";

const pageSize = 25;
function title(name: string) {
  const words = name.replace(/[_-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
const filters = ["All", "Runs freely", "Asks you"] as const;
type Filter = (typeof filters)[number];

function ToolDetail({ app, tool }: { app: string; tool: string }) {
  const query = useTool(app, tool);
  const detail = query.data;
  return (
    <div className="space-y-3 pt-3 text-xs">
      <ReadStatus query={query} what="tool details" />
      {detail && (
        <>
          <p className="max-h-56 overflow-auto whitespace-pre-wrap leading-relaxed" tabIndex={0}>
            {detail.description || "No description provided."}
          </p>
          {detail.reason && <p className="text-muted-foreground">{detail.reason}</p>}
          <div className="space-y-1.5">
            <h3 className="font-medium">Input</h3>
            <pre
              tabIndex={0}
              aria-label="Input"
              className="max-h-56 select-text overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3"
            >
              {detail.input}
            </pre>
          </div>
          <CopyCommand key={detail.command} command={detail.command} />
        </>
      )}
    </div>
  );
}

function ToolRow({ app, tool, lockId }: { app: PageApp; tool: PageTool; lockId: string }) {
  const change = useChange();
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const free = tool.rule === "free" || tool.rule === "inside";
  const locked = tool.rule === "locked";
  return (
    <li className="space-y-1 px-3 py-3 hover:bg-muted/30 @min-[32rem]:px-4">
      <div className="flex flex-col gap-1 @min-[32rem]:flex-row @min-[32rem]:items-start @min-[32rem]:gap-4">
        <button
          className="group flex min-w-0 flex-1 cursor-pointer gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-describedby={locked ? lockId : undefined}
          aria-expanded={open}
          aria-controls={open ? detailId : undefined}
          onClick={() => setOpen(!open)}
        >
          <Icon
            name={open ? "ChevronDown" : "ChevronRight"}
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            aria-hidden
          />
          <span className="min-w-0">
            <span className="block text-sm font-medium leading-5 group-hover:underline">{title(tool.name)}</span>
            {open ? (
              <code className="select-text text-xs text-muted-foreground">{tool.name}</code>
            ) : (
              <span className="mt-0.5 line-clamp-1 text-xs leading-relaxed text-muted-foreground">
                {tool.summary.replace(/ *\u2014 */g, ", ")}
              </span>
            )}
          </span>
        </button>
        <div className="ml-6 flex min-h-7 shrink-0 items-center gap-2 text-xs @min-[32rem]:ml-0">
          {locked ? (
            <>
              <Icon name="Lock" aria-hidden className="size-3.5" /> Always asks
            </>
          ) : (
            <label className="flex min-h-7 cursor-pointer items-center gap-2">
              {tool.rule === "inside" ? "Lookups run freely" : free ? "Runs freely" : "Asks you"}
              <Switch
                size="default"
                checked={free}
                disabled={change.busy}
                aria-label={`Let ${tool.runsOthers ? `lookups inside ${tool.name}` : tool.name} run freely`}
                onCheckedChange={(checked) => void change.run({ do: "rule", app: app.id, tool: tool.name, free: checked })}
              />
            </label>
          )}
        </div>
      </div>
      {change.error}
      {open && (
        <div id={detailId}>
          <ToolDetail app={app.id} tool={tool.name} />
        </div>
      )}
    </li>
  );
}

function ToolList({ app, tools }: { app: PageApp; tools: PageTool[] }) {
  const lockId = useId();
  const results = useRef<HTMLParagraphElement>(null);
  const [filter, setFilter] = useState<Filter>("All");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const words = search.trim().toLowerCase().split(/\s+/);
  const matches = tools.filter((tool) => {
    const free = tool.rule === "free" || tool.rule === "inside";
    if (filter !== "All" && free !== (filter === "Runs freely")) return false;
    const text = `${tool.name} ${tool.summary}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const free = tools.filter((t) => t.rule === "free" || t.rule === "inside").length;
  const counts = { All: tools.length, "Runs freely": free, "Asks you": tools.length - free };
  const count = matches.length;
  const lastPage = Math.max(0, Math.ceil(count / pageSize) - 1);
  const current = Math.min(page, lastPage);
  const start = current * pageSize;
  const end = Math.min(count, start + pageSize);

  const visible = matches.slice(start, end);
  return (
    <section aria-label="App tools" className="space-y-2">
      <div className="flex flex-col gap-3 @min-[34rem]:flex-row">
        <div className="relative flex-1">
          <Icon
            name="Search"
            aria-hidden
            className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            className="pl-9"
            placeholder="Search tools"
            aria-label="Search tools"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(0);
            }}
          />
        </div>
        <div role="group" aria-label="Filter tools" className="flex rounded-lg bg-muted p-0.5">
          {filters.map((option) => (
            <Button
              key={option}
              variant="ghost"
              size="sm"
              aria-pressed={filter === option}
              aria-label={option}
              className="flex-1 gap-1.5 px-2 text-muted-foreground aria-pressed:bg-card aria-pressed:shadow-xs"
              onClick={() => {
                setFilter(option);
                setPage(0);
              }}
            >
              {option} <span className="tabular-nums text-muted-foreground">{fmt(counts[option])}</span>
            </Button>
          ))}
        </div>
      </div>
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <p ref={results} tabIndex={-1} role="status">
          {count > pageSize && `${start + 1}–${end} of `}
          {count.toLocaleString()} {count === 1 ? "tool" : "tools"}
        </p>
        {lastPage > 0 && (
          <div className="flex items-center gap-1">
            <select
              className="cursor-pointer rounded-md border border-input bg-card px-1 py-1 text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Page"
              value={current}
              onChange={(event) => setPage(Number(event.target.value))}
            >
              {Array.from({ length: lastPage + 1 }, (_, i) => (
                <option value={i} key={i}>
                  {i + 1} / {lastPage + 1}
                </option>
              ))}
            </select>
            <Button
              variant="ghost"
              size="sm"
              className="gap-1 px-1.5"
              disabled={!current}
              onClick={() => setPage(current - 1)}
            >
              <Icon name="ChevronRight" className="rotate-180" aria-hidden /> Previous
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="gap-1 px-1.5"
              disabled={current === lastPage}
              onClick={() => setPage(current + 1)}
            >
              Next <Icon name="ChevronRight" aria-hidden />
            </Button>
          </div>
        )}
      </div>
      {visible.some((tool) => tool.rule === "locked") && (
        <p id={lockId} className="flex items-start gap-2 pb-1 text-xs text-muted-foreground">
          <Icon name="Lock" className="size-3.5 shrink-0" aria-hidden />
          Locked tools can change something, so they always ask.
        </p>
      )}
      {count ? (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {visible.map((tool) => (
            <ToolRow key={tool.name} app={app} tool={tool} lockId={lockId} />
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">No matching tools. Try another search or filter.</p>
      )}
      {current < lastPage && (
        <Button
          className="w-full"
          variant="outline"
          size="sm"
          onClick={() => {
            setPage(current + 1);
            results.current?.focus();
          }}
        >
          Next page of tools <Icon name="ChevronRight" aria-hidden />
        </Button>
      )}
    </section>
  );
}

export function Tools({ app }: { app: PageApp }) {
  const query = useTools(app.id);
  return (
    <>
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">{app.name} tools</h1>
        <p className="max-w-prose text-muted-foreground">
          Select a tool for details. Switch it on to let agents use it without asking in any chat.
        </p>
      </header>
      <Lookups app={app} />
      {app.problem && (
        <p role="alert" className="text-destructive">
          {app.problem}
        </p>
      )}
      <ReadStatus query={query} what="tools" />
      {query.data &&
        (query.data.tools.length ? (
          <ToolList app={app} tools={query.data.tools} />
        ) : app.tools ? (
          <p>This app has no tools to show.</p>
        ) : (
          !app.problem &&
          (app.login !== "own" || app.needsKey ? (
            <p>Tool list unavailable. Check the connection in Your apps.</p>
          ) : (
            <SignIn app={app} />
          ))
        ))}
    </>
  );
}
