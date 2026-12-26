import { useEffect, useRef, useState } from "react";
import { experimental_usePluginId, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import type { PageApp } from "@/lib/contract";
import { AccessControl } from "./access";
import { AppForm } from "./app-form";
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
        <h3 className="font-semibold">{name}</h3>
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
  const { lookupsToAllow: tools, insideToAllow: inside } = app;
  if (tools + inside === 0) return null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/60 px-3 py-2 text-xs">
        <p className="min-w-0 flex-auto basis-52">
          {tools > 0 && `${app.name} says ${numberOf(tools, "tool")} only ${tools === 1 ? "looks" : "look"} things up. `}
          {inside > 0 && `${numberOf(inside, tools > 0 ? "other tool" : "tool")} ${inside === 1 ? "runs" : "run"} both lookups and changes. `}
          {inside > 0
            ? "Let the lookups run without asking in every chat? Anything that sends, changes or spends still asks you."
            : `Let ${tools === 1 ? "it" : "them"} run without asking in every chat?`}
        </p>
        <Button
          size="sm"
          variant="outline"
          className="bg-card"
          disabled={change.busy}
          onClick={() => void change.run({ do: "allow-lookups", app: app.id })}
        >
          {change.busy ? "Allowing…" : inside > 0 ? "Allow lookups" : `Allow ${numberOf(tools, "lookup")}`}
        </Button>
      </div>
      {change.error}
    </div>
  );
}

function Example({ app, prompt, added }: { app: PageApp; prompt: string; added: boolean }) {
  const navigate = useBbNavigate();
  const preference = `${experimental_usePluginId()}:hide-example:${app.id}`;
  const [hidden, setHidden] = useState(() => {
    try {
      return !added && localStorage.getItem(preference) === "yes";
    } catch {
      return false;
    }
  });
  if (hidden) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
      <p className="min-w-0 flex-auto basis-60 leading-relaxed">
        <span className="block text-xs font-medium text-muted-foreground">Try it</span>“{prompt}”
      </p>
      <div className="flex items-center gap-1">
        <Button
          size="sm"
          variant={added ? "default" : "outline"}
          onClick={() => navigate.toCompose({ initialPrompt: prompt, focusPrompt: true })}
        >
          Draft in new chat <Icon name="ArrowRight" aria-hidden />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="px-2"
          aria-label={`Dismiss ${app.name} example`}
          onClick={() => {
            setHidden(true);
            try {
              localStorage.setItem(preference, "yes");
            } catch {
              // Dismiss for this visit when storage is unavailable.
            }
          }}
        >
          <Icon name="X" aria-hidden />
        </Button>
      </div>
    </div>
  );
}

/** "785 run freely, 3 ask you", or "all run freely". */
function toolCounts({ total, free, inside, asks, off }: NonNullable<PageApp["tools"]>): string {
  if (free === total) return "all run freely";
  const some = (count: number, one: string, more: string) => (count > 0 ? [`${fmt(count)} ${count === 1 ? one : more}`] : []);
  return [
    ...(free > 0 ? some(free, "runs freely", "run freely") : ["none run freely"]),
    ...some(inside, "depends on the action", "depend on the action"),
    ...some(asks, "asks you", "ask you"),
    ...some(off, "is off", "are off"),
  ].join(", ");
}

export function AppRow({
  app,
  added,
  tried,
  onRemoved,
}: {
  app: PageApp;
  added: boolean;
  tried: boolean;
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
  const keyed = app.login === "key";
  const canKey = !bb && !app.builtIn;
  const needsKey = canKey && app.needsKey && !keyed;
  const [editing, setEditing] = useState(false);
  const [updated, setUpdated] = useState(false);
  const signedOut = !tools && !problem && !bb && !keyed && !needsKey;
  const login = bb
    ? "BB login"
    : needsKey
      ? "Needs key"
      : !keyed
        ? "App sign-in"
        : app.savedKey
          ? `Key from Env Catalog: ${app.savedKey}`
          : "Key";
  function toggleManage() {
    setManage(!manage);
    setConfirm(false);
    setEditing(false);
  }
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
      Undo conversion
    </Button>
  );
  return (
    <section
      tabIndex={-1}
      aria-label={app.name}
      ref={section}
      className="space-y-3 rounded-lg p-4 outline-none focus-visible:ring-1 focus-visible:ring-ring"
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
                · {toolCounts(tools)}
              </span>
            </p>
          ) : (
            !problem &&
            !needsKey && (
              <p role="status">
                {bb || keyed ? "Tool list unavailable" : added ? "Sign in to finish connecting this app." : "Needs sign-in"}
              </p>
            )
          )}
          <button
            className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded-sm text-left text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            aria-expanded={manage}
            onClick={toggleManage}
          >
            <Icon name="Lock" aria-hidden className="size-3.5" />
            {login}
            <Icon name="ChevronDown" className={manage ? "size-3.5 rotate-180" : "size-3.5"} aria-hidden />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {tools && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate.toPluginPanel("home", { subPath: `apps/${app.id}` })}
            >
              View tools <span className="sr-only">for {app.name}</span>
              <Icon name="ChevronRight" aria-hidden />
            </Button>
          )}
          {signedOut && <SignIn app={app} />}
          <Button
            variant="ghost"
            size="sm"
            className="px-1.5"
            aria-label={`Manage ${app.name}`}
            aria-expanded={manage}
            onClick={toggleManage}
          >
            <Icon name="MoreHorizontal" aria-hidden />
          </Button>
        </div>
      </div>
      {needsKey && <p role="status">{app.name} doesn’t offer a sign-in here. Add its key.</p>}
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      {(manage || problem || !tools || needsKey) && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {manage && !needsKey && (
            <p className="w-full text-muted-foreground">
              {bb
                ? "BB keeps the login and lends CLI Manager a one-hour pass. CLI Manager never sees the key. Undo restores the old project settings and removes this app here."
                : keyed
                  ? app.savedKey
                    ? "BB reads this key from Env Catalog each time."
                    : "BB stores your key encrypted on your BB server."
                  : "CLI Manager connects directly to the app. If it needs a login, you sign in on the app’s own page and BB stores the login encrypted."}
            </p>
          )}
          {canKey && (needsKey || keyed || signedOut || problem) && (
            <Button
              variant={needsKey || (keyed && problem) ? "default" : "ghost"}
              size="sm"
              aria-expanded={editing}
              onClick={() => {
                setEditing(!editing);
                setConfirm(false);
                setUpdated(false);
              }}
            >
              {editing ? "Cancel" : keyed ? "Replace key" : needsKey || problem ? "Add key" : "Use a key instead"}
            </Button>
          )}
          {!needsKey && (
            <Button
              variant="outline"
              size="sm"
              disabled={change.busy}
              onClick={() => void change.run({ do: "refresh", app: app.id })}
            >
              {change.busy && !confirm ? "Working…" : "Check again"}
            </Button>
          )}
          {bb && !added && undo}
          {!bb && (tools || !app.builtIn) && (
            <Button
              variant="ghost"
              size="sm"
              ref={disconnect}
              disabled={change.busy}
              onClick={() => {
                setConfirm(!confirm);
                setEditing(false);
              }}
              aria-expanded={confirm}
            >
              Disconnect
            </Button>
          )}
        </div>
      )}
      {editing && canKey && (
        <AppForm
          app={app}
          onDone={() => {
            setEditing(false);
            setUpdated(true);
            section.current?.focus();
          }}
        />
      )}
      {updated && (
        <p role="status" className="text-xs">
          Key updated for {app.name}.
        </p>
      )}
      {confirm && (
        <div role="group" aria-label={`Disconnect ${app.name}?`} className="space-y-2 rounded-md bg-muted p-3">
          <p>
            Disconnect {app.name}? CLI Manager will forget its {keyed ? "key" : "sign-in"} and your tool rules for all chats.
          </p>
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
      {tools && <AccessControl app={app} />}
      {app.alsoInMcp && app.access !== "full" && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Icon name="AlertTriangle" aria-hidden className="size-4 text-[var(--warning)]" />
          <p className="flex-auto basis-52">
            Agents can also reach {app.name} through BB’s MCP connections, where nothing asks you first.
          </p>
          <McpSettings />
        </div>
      )}
      {app.example && !problem && !needsKey && !!tools?.total && (added || !tried) && (
        <Example prompt={app.example} app={app} added={added} />
      )}
      {!needsKey && !problem && <Lookups app={app} />}
    </section>
  );
}
