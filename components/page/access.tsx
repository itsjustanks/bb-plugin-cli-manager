import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { PageApp } from "@/lib/contract";
import { useChange } from "./shared";

type Access = PageApp["access"];
const levels: Record<Access, { label: string; means: string }> = {
  ask: { label: "Ask about everything", means: "Agents ask before every tool, except the ones you let run freely." },
  risky: {
    label: "Ask only about risky things",
    means: "Lookups, drafts and ordinary edits run freely. Sending, publishing, deleting, spending, ads, sharing access, passwords and code ask you.",
  },
  full: { label: "Full access", means: "Nothing asks you, like a normal MCP connection. Agents can send, spend and delete." },
};

export const selectStyle =
  "h-8 cursor-pointer rounded-md border border-input bg-card px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60";

/** What asks the user in one app. Full access takes a second click. */
export function AccessControl({ app }: { app: PageApp }) {
  const change = useChange();
  const [confirm, setConfirm] = useState(false);
  const meansId = useId();
  const select = useRef<HTMLSelectElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirm) cancel.current?.focus();
  }, [confirm]);
  const pick = (access: Access) => {
    setConfirm(access === "full");
    if (access !== "full") void change.run({ do: "access", app: app.id, access });
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        <select
          ref={select}
          className={selectStyle}
          aria-label={`What asks you in ${app.name}`}
          aria-describedby={meansId}
          value={confirm ? "full" : app.access}
          disabled={change.busy || confirm}
          onChange={(event) => pick(event.target.value as Access)}
        >
          {Object.entries(levels).map(([access, { label }]) => (
            <option key={access} value={access}>
              {label}
            </option>
          ))}
        </select>
        <p id={meansId} className="min-w-0 flex-1 basis-60 leading-relaxed text-muted-foreground">
          {levels[confirm ? "full" : app.access].means}
        </p>
      </div>
      {confirm && (
        <div role="group" aria-label={`Give agents full access to ${app.name}?`} className="space-y-2 rounded-md bg-muted p-3">
          <p>Let every agent use {app.name} without asking you? Tools you set to ask, or switched off, stay that way.</p>
          <div className="flex flex-wrap gap-2">
            <Button
              ref={cancel}
              variant="outline"
              size="sm"
              disabled={change.busy}
              onClick={() => {
                setConfirm(false);
                requestAnimationFrame(() => select.current?.focus());
              }}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={change.busy}
              onClick={() => void change.run({ do: "access", app: app.id, access: "full" }, () => setConfirm(false))}
            >
              {change.busy ? "Saving…" : "Yes, full access"}
            </Button>
          </div>
        </div>
      )}
      {change.error}
    </div>
  );
}
