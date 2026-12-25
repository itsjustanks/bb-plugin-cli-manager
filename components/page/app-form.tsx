import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import type { NewKey } from "@/lib/change";
import type { PageApp, SavedKey } from "@/lib/contract";
import { useSavedKeys } from "./data";
import { ReadStatus, useChange } from "./shared";

export type OnAdded = (id: string | null) => void;

function Catalog({ keys }: { keys: SavedKey[] }) {
  const [filter, setFilter] = useState("");
  const matches = keys.filter(({ name, service }) =>
    `${name} ${service ?? ""}`.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  return (
    <div className="space-y-2">
      <Input
        type="search"
        aria-label="Search keys by name or service"
        placeholder="Search by name or service"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
      />
      <div role="radiogroup" aria-label="Saved keys" className="max-h-44 overflow-y-auto rounded-md border border-border">
        {!matches.length && (
          <p role="status" className="p-3 text-muted-foreground">
            No keys match. Try another name.
          </p>
        )}
        {matches.map(({ name, service }) => (
          <label
            key={name}
            className="flex min-h-10 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted focus-within:bg-muted"
          >
            <input type="radio" required name="saved" value={name} className="shrink-0 accent-foreground" />
            <span className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-3 gap-y-1">
              <span className="font-medium">{name}</span>
              {service && <span className="text-muted-foreground">{service}</span>}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

function KeyFields({ host }: { host: string }) {
  const query = useSavedKeys();
  const keys = query.data?.keys;
  const [useCatalog, setUseCatalog] = useState(false);
  const catalog = useCatalog && !!keys?.length;
  const [custom, setCustom] = useState(false);
  return (
    <div className="space-y-3 text-xs">
      {!!keys?.length && (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Key source">
          <Button type="button" variant="ghost" size="sm" aria-pressed={!catalog} onClick={() => setUseCatalog(false)}>
            Paste a key
          </Button>
          <Button type="button" variant="ghost" size="sm" aria-pressed={catalog} onClick={() => setUseCatalog(true)}>
            Use one from Env Catalog
          </Button>
        </div>
      )}
      {catalog ? (
        <Catalog keys={keys} />
      ) : (
        <label className="block space-y-1.5 font-medium">
          App key
          <Input type="password" autoComplete="off" required name="value" placeholder="Paste your key" />
        </label>
      )}
      <div className="flex items-start gap-2 leading-relaxed text-muted-foreground">
        <Icon name="Lock" aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        <div className="space-y-1">
          <p>
            {host ? (
              <>
                Sent only to <strong className="font-medium text-foreground">{host}</strong>.{" "}
              </>
            ) : (
              "Enter the address to check where the key will go. "
            )}
            {catalog ? "BB reads this key from Env Catalog each time." : "Stored encrypted on your BB server."}
          </p>
          {catalog && (
            <p>
              Agents can read ordinary Env Catalog entries themselves. If the key can spend money, paste it here instead.
            </p>
          )}
        </div>
      </div>
      <ReadStatus query={query} what="saved keys" />
      <button
        type="button"
        className="flex cursor-pointer items-center gap-1.5 rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        aria-expanded={custom}
        onClick={() => setCustom(!custom)}
      >
        <Icon name={custom ? "ChevronDown" : "ChevronRight"} aria-hidden className="size-3.5" />
        This app uses a different header
      </button>
      {custom && (
        <label className="block space-y-1.5 font-medium">
          Header name
          <Input name="header" maxLength={60} placeholder="x-api-key" />
          <span className="block font-normal text-muted-foreground">Leave blank to use the usual Authorization header.</span>
        </label>
      )}
    </div>
  );
}

type FormProps =
  | { app: PageApp; onDone: () => void }
  | { initialName?: string; initialUrl?: string; requireKey?: boolean; onAdded: OnAdded };

function readKey(form: HTMLFormElement, fields: FormData): NewKey | undefined {
  const header = String(fields.get("header") ?? "").trim() || null;
  const input = form.elements.namedItem("value") as HTMLInputElement | null;
  if (input) {
    const value = input.value.trim();
    input.value = "";
    if (value) return { value, header };
  }
  const saved = fields.get("saved");
  if (saved) return { saved: String(saved), header };
}

export function AppForm(props: FormProps) {
  const change = useChange();
  const editing = "app" in props;
  const required = editing || !!props.requireKey;
  const [withKey, setWithKey] = useState(required);
  const [url, setUrl] = useState(editing ? props.app.url : (props.initialUrl ?? ""));
  const address = URL.canParse(url) ? new URL(url) : null;
  const host = address?.protocol === "https:" ? address.host : "";
  const hint = useId();
  const [missing, setMissing] = useState(false);
  return (
    <form
      className="space-y-3 rounded-lg border border-border bg-card p-4 @min-[36rem]:p-5"
      autoComplete="off"
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        if (change.busy) return;
        const form = event.currentTarget;
        const fields = new FormData(form);
        const key = readKey(form, fields);
        setMissing(withKey && !key);
        if (withKey && !key) return;
        if (editing) {
          if (key) void change.run({ do: "set-key", app: props.app.id, key }, props.onDone);
        } else {
          const name = String(fields.get("name")).trim();
          void change.run({ do: "add", name, url: url.trim(), key }, props.onAdded);
        }
      }}
    >
      <fieldset disabled={change.busy} className="min-w-0 space-y-4">
        {!editing && (
          <div className="grid gap-3 @min-[36rem]:grid-cols-[1fr_1.6fr]">
            <label className="space-y-1.5 text-xs font-medium">
              App name
              <Input required name="name" maxLength={60} defaultValue={props.initialName} placeholder="App name" />
            </label>
            <div className="space-y-1.5 text-xs">
              <label className="block space-y-1.5 font-medium">
                Address
                <Input
                  required
                  type="url"
                  name="url"
                  pattern="https://.+"
                  title="Start the address with https://"
                  placeholder="https://example.com/mcp"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  aria-describedby={hint}
                />
              </label>
              <p id={hint} className="text-muted-foreground">
                The app’s help pages call this its MCP server address.
              </p>
            </div>
          </div>
        )}
        {!required && (
          <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-foreground"
              checked={withKey}
              onChange={(event) => {
                setWithKey(event.target.checked);
                setMissing(false);
              }}
            />
            Use a key <span className="text-xs text-muted-foreground">(optional)</span>
          </label>
        )}
        {withKey && <KeyFields host={host} />}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button type="submit">
            {change.busy ? (withKey ? "Checking key…" : "Adding…") : editing ? "Save key" : "Add app"}
          </Button>
          {withKey && (
            <p role="status" className="text-xs text-muted-foreground">
              {change.busy ? "Checking your key. This can take a few seconds." : "BB checks your key before saving it."}
            </p>
          )}
        </div>
      </fieldset>
      {missing && <p role="alert">Choose a key or paste one.</p>}
      {change.error}
    </form>
  );
}
