import { useEffect, useRef, useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Icon } from "@/components/ui/icon";
import { SettingsSection } from "@/components/ui/settings-section";
import type { McpConnection, PageApp } from "@/lib/contract";
import { SignIn, useChange } from "./shared";

const row =
  "flex flex-col gap-3 @min-[36rem]/settings:flex-row @min-[36rem]/settings:items-center @min-[36rem]/settings:justify-between";

function AppName({ name, host }: { name: string; host: string }) {
  return (
    <div className="min-w-0">
      <h3 className="font-medium">{name}</h3>
      <p className="text-xs text-muted-foreground">{host}</p>
    </div>
  );
}

export function AppRow({ app, added }: { app: PageApp; added: boolean }) {
  const navigate = useBbNavigate();
  const change = useChange();
  const [confirm, setConfirm] = useState(false);
  const section = useRef<HTMLElement>(null);
  const disconnect = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const { tools, problem } = app;
  useEffect(() => {
    if (added) section.current?.focus();
  }, [added]);

  useEffect(() => {
    if (confirm) cancel.current?.focus();
  }, [confirm]);

  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-label={app.name}
      className="space-y-3 rounded-sm py-3 outline-offset-4 first:pt-0 last:pb-0 focus-visible:outline-ring"
    >
      <div className={row}>
        <div className="min-w-0 space-y-1.5">
          <AppName {...app} />
          {tools && (
            <p className="text-xs">
              {tools.total.toLocaleString()} {tools.total === 1 ? "tool" : "tools"} · {tools.free.toLocaleString()}{" "}
              {tools.free === 1 ? "runs" : "run"} freely
            </p>
          )}
          {!tools && !problem && (
            <p role="status" className="text-xs">
              {added ? "Sign in to finish connecting this app." : "Needs sign-in"}
            </p>
          )}
          {problem && (
            <p role="alert" className="text-xs text-destructive">
              {problem}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1 @min-[36rem]/settings:justify-end">
          {tools && (
            <Button size="sm" variant="outline" onClick={() => navigate.toPluginPanel("home", { subPath: `apps/${app.id}` })}>
              View tools <span className="sr-only">for {app.name}</span>
              <Icon name="ChevronRight" aria-hidden />
            </Button>
          )}
          {!tools && <SignIn app={app} />}
          <Button
            size="sm"
            variant="ghost"
            disabled={change.busy}
            onClick={() => void change.run({ do: "refresh", app: app.id })}
          >
            {change.busy && !confirm ? "Checking…" : "Check again"}
          </Button>
          {(tools || !app.builtIn) && (
            <Button
              size="sm"
              variant="ghost"
              className="text-muted-foreground"
              ref={disconnect}
              disabled={change.busy}
              aria-expanded={confirm}
              onClick={() => setConfirm(!confirm)}
            >
              Disconnect
            </Button>
          )}
        </div>
      </div>
      {confirm && (
        <div role="group" aria-label={`Disconnect ${app.name}?`} className="space-y-2 rounded-md bg-muted p-3">
          <p>Disconnect {app.name}? CLI Manager will forget its sign-in and your tool rules for all chats.</p>
          <div className="flex flex-wrap gap-2">
            <Button
              ref={cancel}
              variant="outline"
              size="sm"
              disabled={change.busy}
              onClick={() => {
                setConfirm(false);
                disconnect.current?.focus();
              }}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={change.busy}
              onClick={() => void change.run({ do: "remove", app: app.id }, () => setConfirm(false))}
            >
              {change.busy ? "Disconnecting…" : "Yes, disconnect"}
            </Button>
          </div>
        </div>
      )}
      {change.error}
      {app.alsoInMcp && (
        <div className={`${row} border-t border-border pt-3`}>
          <div className="flex items-start gap-2 text-xs leading-relaxed">
            <Icon name="TriangleAlert" aria-hidden className="mt-0.5 size-4 shrink-0" />
            <p>
              Agents can also reach {app.name} through BB’s MCP connections, where nothing asks you first.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="w-fit"
            onClick={() => navigate.experimental_toPluginManagement("bb--mcp-gateway")}
          >
            Open MCP settings
          </Button>
        </div>
      )}
    </section>
  );
}

type OnAdded = (id: string | null) => void;

function Connection({ connection, onAdded }: { connection: McpConnection; onAdded: OnAdded }) {
  const { name, url, problem } = connection;
  const change = useChange();
  return (
    <li className="space-y-2 py-3 first:pt-0">
      <div className={row}>
        <AppName {...connection} />
        {problem ? (
          <p className="w-full max-w-sm text-xs text-muted-foreground">{problem}</p>
        ) : (
          <Button
            variant="outline"
            className="w-fit"
            size="sm"
            disabled={change.busy}
            onClick={() => void change.run({ do: "add", name, url }, onAdded)}
          >
            {change.busy ? "Adding…" : "Add"} <span className="sr-only">{name}</span>
          </Button>
        )}
      </div>
      {change.error}
    </li>
  );
}

function AddForm({ onAdded }: { onAdded: OnAdded }) {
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
      <div className="grid items-end gap-3 @min-[32rem]/settings:grid-cols-[1fr_1.6fr_auto]">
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

export function AddApps({ connections, onAdded }: { connections: McpConnection[]; onAdded: OnAdded }) {
  const ready = connections.filter(({ problem }) => !problem);
  const others = connections.filter(({ problem }) => problem);
  const rows = (items: McpConnection[]) =>
    items.map((item) => <Connection key={item.name + item.url} connection={item} onAdded={onAdded} />);
  return (
    <SettingsSection
      title="Turn an MCP into a command"
      banner={
        <p className="text-xs text-muted-foreground">
          {ready.length ? "Add one of your BB connections, or enter an app’s MCP address." : "Enter the MCP address from your app."}{" "}
          Every tool in a new app asks you first, until you say it can run freely.
        </p>
      }
    >
      {ready.length > 0 && <ul className="mb-4 divide-y divide-border border-b border-border">{rows(ready)}</ul>}
      <AddForm onAdded={onAdded} />
      {others.length > 0 && (
        <details className="mt-4 border-t border-border pt-3 text-sm">
          <summary className="w-fit cursor-pointer rounded-sm text-xs text-muted-foreground outline-offset-4 hover:text-foreground focus-visible:outline-ring">
            {others.length === 1 ? "1 connection" : `${others.length} connections`} can’t be added yet
          </summary>
          <ul className="mt-3 divide-y divide-border">{rows(others)}</ul>
        </details>
      )}
    </SettingsSection>
  );
}
