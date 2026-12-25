import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import type { Change } from "@/lib/change";
import type { PageApp } from "@/lib/contract";
import { sendChange } from "./data";

export function useChange() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(change: Change, onSuccess?: (id: string | null) => void) {
    setBusy(true);
    setError(null);
    try {
      const id = await sendChange(change);
      onSuccess?.(id);
    } catch (cause) {
      setError(`Couldn't make that change. ${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setBusy(false);
    }
  }
  return {
    busy,
    run,
    error: error && (
      <p role="alert" className="text-xs text-destructive">
        {error}
      </p>
    ),
  };
}

export function ReadStatus({
  query,
  what,
}: {
  query: { data: unknown; error: unknown; refetch(): Promise<void> };
  what: string;
}) {
  if (query.error)
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
        Couldn't {query.data ? "update" : "load"} {what}.
        <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    );
  return query.data ? null : (
    <p role="status" className="text-muted-foreground">
      Loading {what}…
    </p>
  );
}

export function SignIn({ app }: { app: PageApp }) {
  return (
    <Button asChild size="sm" variant={app.problem ? "ghost" : "default"}>
      <a
        href={app.signInUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Sign in to ${app.name} (opens in a new tab)`}
      >
        Sign in <Icon name="ExternalLink" aria-hidden />
      </a>
    </Button>
  );
}

export function CopyCommand({ command }: { command: string }) {
  const [status, setStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setStatus("Copied");
    } catch {
      setStatus("Couldn’t copy. Select the command and copy it manually.");
    }
  }
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Command</h3>
        <span role="status" className="ml-auto text-muted-foreground">
          {status}
        </span>
        <Button size="sm" variant="outline" onClick={() => void copy()}>
          <Icon name="Copy" aria-hidden /> Copy command
        </Button>
      </div>
      <pre className="select-text whitespace-pre-wrap rounded-md bg-muted p-3">{command}</pre>
    </div>
  );
}
