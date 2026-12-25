import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Icon } from "@/components/ui/icon";
import type { MachineSettings, McpConnection } from "@/lib/contract";
import { AppName, McpSettings } from "./apps";
import { useOutside } from "./data";
import { CopyCommand, ReadStatus, useChange } from "./shared";
import { fmt, numberOf } from "./space";

export type OnAdded = (id: string | null) => void;
export function AddForm({ onAdded }: { onAdded: OnAdded }) {
  const change = useChange();
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        const name = String(values.get("name")).trim();
        const url = String(values.get("url")).trim();
        void change.run({ do: "add", name, url }, (id) => {
          form.reset();
          onAdded(id);
        });
      }}
    >
      <p className="text-xs text-muted-foreground">
        Use the app’s HTTPS address for sharing tools (MCP). If it needs a key, connect it in BB first.
      </p>
      <div className="grid items-end gap-3 @min-[32rem]:grid-cols-[1fr_1.6fr_auto]">
        <label className="space-y-1.5 text-xs font-medium">
          App name
          <Input required name="name" maxLength={60} placeholder="Example" disabled={change.busy} />
        </label>
        <label className="space-y-1.5 text-xs font-medium">
          MCP address
          <Input
            required
            type="url"
            pattern="https://.+"
            title="Start the address with https://"
            name="url"
            placeholder="https://example.com/mcp"
            disabled={change.busy}
          />
        </label>
        <Button type="submit" disabled={change.busy}>
          <Icon name="Plus" aria-hidden />
          {change.busy ? "Adding…" : "Add app"}
        </Button>
      </div>
      {change.error}
    </form>
  );
}

function Connection({ item, onAdded }: { item: McpConnection; onAdded: OnAdded }) {
  const change = useChange();
  const { name, size, convert, advice } = item;
  return (
    <li className="space-y-2 py-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <AppName {...item} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
          {size && (
            <span>
              {numberOf(size.tools, "tool")} · about{" "}
              <strong className="font-medium text-foreground">{fmt(size.tokens)} tokens</strong> if loaded
            </span>
          )}
          {advice === "checking" && <span role="status">Checking size…</span>}
          {!convert && advice !== "checking" && <span>Can’t convert</span>}
          {convert && (
            <Button
              size="sm"
              variant={advice === "convert" ? "default" : "outline"}
              disabled={change.busy}
              onClick={() => void change.run({ do: "convert", connection: item.id }, onAdded)}
            >
              {change.busy ? "Converting…" : convert === "one-click" ? "Convert" : "Add to sign in"}{" "}
              <span className="sr-only">{name}</span>
              <Icon name="ArrowRight" aria-hidden />
            </Button>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {item.why}
        {convert === "sign-in" && " You can add it here and sign in once. Your BB connection stays as it is."}
      </p>
      {change.error}
    </li>
  );
}

type OutsideApp = MachineSettings["found"][number];
function OutsideRow({ item, machine, onAdded }: { item: OutsideApp; machine: string; onAdded: OnAdded }) {
  const change = useChange();

  return (
    <li className="space-y-2 py-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-medium">{item.name}</h4>
          <p className="text-muted-foreground">
            {item.agent} · {item.host}
          </p>
        </div>
        {item.state === "key" ? (
          <McpSettings />
        ) : (
          item.state === "ready" && (
            <Button
              size="sm"
              variant="outline"
              disabled={change.busy}
              onClick={() => void change.run({ do: "add", name: item.name, url: item.url }, onAdded)}
            >
              {change.busy ? "Adding…" : "Add"} <span className="sr-only">{item.name}</span>
            </Button>
          )
        )}
      </div>
      {item.state === "key" && <p>This app needs a key. Connect it in BB first.</p>}
      {item.state === "added" && (
        <>
          <p>
            Already in CLI Manager. Once it works here, remove the original from {item.agent} on {machine}. BB can’t switch it
            off.
          </p>
          {item.remove ? <CopyCommand command={item.remove} /> : <code className="select-text">{item.path}</code>}
        </>
      )}
      {change.error}
    </li>
  );
}

function Machines({ onAdded }: { onAdded: OnAdded }) {
  const query = useOutside();
  return (
    <div className="space-y-3 pb-4">
      <p className="text-xs text-muted-foreground">
        Adding an app here leaves the original in place. Remove it on that machine once the app works here.
      </p>
      <ReadStatus query={query} what="agent settings" />
      {query.data?.machines.length === 0 && <p>No machines available.</p>}
      {query.data?.machines.map(({ machine, problem, found }) => (
        <section key={machine}>
          <h3 className="font-medium">{machine}</h3>
          {problem ? (
            <p className="text-xs text-destructive" role="alert">
              {problem}
            </p>
          ) : (
            !found.length && <p className="text-xs text-muted-foreground">No web connections found.</p>
          )}
          <ul className="divide-y divide-border">
            {found.map((item) => (
              <OutsideRow key={item.id} item={item} machine={machine} onAdded={onAdded} />
            ))}
          </ul>
        </section>
      ))}
      {query.data && (
        <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          {query.isFetching ? "Checking…" : "Scan again"}
        </Button>
      )}
    </div>
  );
}

export function Connections({ connections, onAdded }: { connections: McpConnection[]; onAdded: OnAdded }) {
  const [scan, setScan] = useState(false);
  const top = connections.filter((item) => item.advice !== "keep");
  const rest = connections.filter((item) => item.advice === "keep");
  const rows = (items: McpConnection[]) => (
    <ul className="divide-y divide-border">
      {items.map((item) => (
        <Connection item={item} key={item.id} onAdded={onAdded} />
      ))}
    </ul>
  );
  return (
    <>
      <div className="space-y-1">
        <h2 className="text-base font-semibold">BB connections</h2>
        <p className="text-xs text-muted-foreground">
          MCP lets apps share tools with agents. Only tools an agent loads take up chat space. Converting an app keeps the login
          BB has, and stops chats loading its tools in every project. Its tools then ask you first.
        </p>
      </div>
      <div className="divide-y divide-border rounded-lg border border-border bg-card px-4">
        {top.length ? (
          rows(top)
        ) : (
          <p className="flex items-center gap-2 py-4">
            <Icon name="CircleCheck" className="size-4 text-[var(--success)]" aria-hidden />
            {rest.length ? "No conversions recommended." : "No other BB connections found."}
          </p>
        )}
        {rest.length > 0 && (
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-sm py-3 text-xs font-medium focus-visible:ring-2 focus-visible:ring-ring">
              <Icon name="ChevronRight" className="size-4 group-open:rotate-90" aria-hidden />
              Review {numberOf(rest.length, "other connection")}
            </summary>
            {rows(rest)}
          </details>
        )}
        <div>
          <Button size="sm" variant="ghost" className="my-1.5 -ml-2 px-2" aria-expanded={scan} onClick={() => setScan(!scan)}>
            <Icon name="Laptop" aria-hidden />
            {scan ? "Hide agent settings" : "Check Claude and Codex settings"}
          </Button>
          {scan && <Machines onAdded={onAdded} />}
        </div>
      </div>
    </>
  );
}
