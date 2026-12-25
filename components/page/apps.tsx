import { useEffect, useRef, useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import type { PageApp } from "@/lib/contract";
import { SignIn, useChange } from "./shared";
import { numberOf, fmt } from "./space";

export function AppName({ name, host }: { name: string; host: string }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span
        aria-hidden
        className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-muted/60 text-xs font-semibold"
      >
        {name
          .split(/[^\p{L}\p{N}]+/u)
          .filter(Boolean)
          .slice(0, 2)
          .map((word) => word[0])
          .join("")
          .toUpperCase()}
      </span>
      <div className="min-w-0">
        <h3 className="font-medium">{name}</h3>
        <p className="text-xs text-muted-foreground">{host}</p>
      </div>
    </div>
  );
}

export function McpSettings() {
  const navigate = useBbNavigate();
  return (
    <Button size="sm" variant="outline" onClick={() => navigate.experimental_toPluginManagement("bb--mcp-gateway")}>
      Open MCP settings
    </Button>
  );
}

export function Lookups({ app }: { app: PageApp }) {
  const change = useChange();
  if (!app.lookupsToAllow) return null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/60 px-3 py-2 text-xs">
        <p className="min-w-0 flex-auto basis-52">
          {app.name} says {numberOf(app.lookupsToAllow, "tool")} {app.lookupsToAllow === 1 ? "only looks" : "only look"} things
          up. Let {app.lookupsToAllow === 1 ? "it" : "them"} run without asking in every chat?
        </p>
        <Button
          size="sm"
          variant="outline"
          className="bg-card"
          disabled={change.busy}
          onClick={() => void change.run({ do: "allow-lookups", app: app.id })}
        >
          {change.busy ? "Allowing…" : `Allow ${numberOf(app.lookupsToAllow, "lookup")}`}
        </Button>
      </div>
      {change.error}
    </div>
  );
}

export function AppRow({
  app,
  added,
  onRemoved,
}: {
  app: PageApp;
  added: boolean;
  onRemoved: (name: string, undo: boolean) => void;
}) {
  const navigate = useBbNavigate();
  const change = useChange();
  const [manage, setManage] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const section = useRef<HTMLElement>(null);
  const disconnect = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const { tools, problem } = app;
  const bb = app.login === "bb";
  useEffect(() => {
    if (added) section.current?.focus();
  }, [added]);
  useEffect(() => {
    if (confirm) cancel.current?.focus();
  }, [confirm]);

  const undo = (
    <Button
      size="sm"
      variant="outline"
      disabled={change.busy}
      onClick={() => void change.run({ do: "move-back", app: app.id }, () => onRemoved(app.name, true))}
    >
      <Icon name="ArrowTurnBackward" aria-hidden /> Undo conversion
    </Button>
  );
  return (
    <section
      tabIndex={-1}
      aria-label={app.name}
      ref={section}
      className="space-y-3 rounded-md py-4 outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-card"
    >
      {added && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="flex items-center gap-2">
            <Icon name="CircleCheck" className="size-4 shrink-0 text-[var(--success)]" aria-hidden />
            {bb
              ? `${app.name} moved to CLI Manager.${app.alsoInMcp ? "" : " Direct access is off in BB projects."}`
              : `${app.name} added.`}
          </span>
          {bb && undo}
        </div>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-3 @min-[38rem]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto]">
        <div className="col-span-2 @min-[38rem]:col-span-1">
          <AppName {...app} />
        </div>
        <div className="space-y-1 text-xs">
          {tools ? (
            <p>
              {numberOf(tools.total, "tool")}{" "}
              <span className="text-muted-foreground">
                · {fmt(tools.free)} {tools.free === 1 ? "runs" : "run"} freely
              </span>
            </p>
          ) : (
            !problem && (
              <p role="status">
                {bb ? "Tool list unavailable" : added ? "Sign in to finish connecting this app." : "Needs sign-in"}
              </p>
            )
          )}
          <button
            className="inline-flex cursor-pointer items-center gap-1 rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            aria-expanded={manage}
            onClick={() => {
              setManage(!manage);
              setConfirm(false);
            }}
          >
            <Icon name="Lock" aria-hidden className="size-3.5" />
            {bb ? "BB login" : "App sign-in"}
            <Icon name={manage ? "ChevronUp" : "ChevronDown"} className="size-3.5" aria-hidden />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {tools && (
            <Button size="sm" variant="outline" onClick={() => navigate.toPluginPanel("home", { subPath: `apps/${app.id}` })}>
              View tools <span className="sr-only">for {app.name}</span>
              <Icon name="ChevronRight" aria-hidden />
            </Button>
          )}
          {!tools && !problem && !bb && <SignIn app={app} />}
          <Button
            variant="ghost"
            size="sm"
            className="px-1.5"
            aria-label={`Manage ${app.name}`}
            aria-expanded={manage}
            onClick={() => {
              setManage(!manage);
              setConfirm(false);
            }}
          >
            <Icon name="MoreHorizontal" aria-hidden />
          </Button>
        </div>
      </div>
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      {(manage || problem || !tools) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {manage && (
            <p className="w-full text-muted-foreground">
              {bb
                ? "BB keeps the login and lends CLI Manager a one-hour pass. CLI Manager never sees the key. Undo restores the old project settings and removes this app here."
                : "CLI Manager connects directly to the app. If it needs a login, you sign in on the app’s own page and BB stores the login encrypted."}
            </p>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={change.busy}
            onClick={() => void change.run({ do: "refresh", app: app.id })}
          >
            <Icon name="ArrowReloadHorizontal" aria-hidden />
            {change.busy && !confirm ? "Working…" : "Check again"}
          </Button>
          {bb && !added && undo}
          {!bb && (tools || !app.builtIn) && (
            <Button
              variant="ghost"
              size="sm"
              ref={disconnect}
              disabled={change.busy}
              onClick={() => setConfirm(!confirm)}
              aria-expanded={confirm}
            >
              Disconnect
            </Button>
          )}
        </div>
      )}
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
              onClick={() =>
                void change.run({ do: "remove", app: app.id }, () => {
                  setConfirm(false);
                  onRemoved(app.name, false);
                })
              }
            >
              {change.busy ? "Disconnecting…" : "Yes, disconnect"}
            </Button>
          </div>
        </div>
      )}
      {change.error}
      {app.alsoInMcp && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Icon name="AlertTriangle" aria-hidden className="size-4 text-[var(--warning)]" />
          <p className="flex-auto basis-52">
            Agents can also reach {app.name} through BB’s MCP connections, where nothing asks you first.
          </p>
          <McpSettings />
        </div>
      )}
      <Lookups app={app} />
    </section>
  );
}
