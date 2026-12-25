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
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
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
