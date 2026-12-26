// The CLI Manager section beside a chat: the connected apps, and a switch for
// each that turns it off for the agents in that chat.
import { useState } from "react";
import {
  experimental_Icon as Icon,
  experimental_InfoList as InfoList,
  experimental_InfoListRow as InfoListRow,
  experimental_InfoSection as InfoSection,
  experimental_ThreadContextCardRow as CardRow,
  experimental_useRpcQuery as useRpcQuery,
  useBbNavigate,
} from "@get-bb/plugin-sdk/app";
import { advice, Breakdown, numberOf, verdict } from "./page/space";
import { sendChange, useChatTokenUse } from "./page/data";
import { amount, groupNames } from "./page/token-details";
import { ReadStatus } from "./page/shared";
import { Switch } from "@/components/ui/switch";
import { rpcContract, type ThreadApp } from "@/lib/contract";

const LINK =
  "rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

export function ThreadApps({ threadId, place }: { threadId: string; place: "card" | "info" }) {
  const navigate = useBbNavigate();
  const chat = useRpcQuery({ contract: rpcContract, method: "chat", input: { threadId } });
  const apps = useRpcQuery({ contract: rpcContract, method: "apps", input: { threadId } });
  // Shown at once, until the list says the same or the change failed.
  const [picked, setPicked] = useState<{ app: string; on: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  async function use(app: string, on: boolean) {
    setPicked({ app, on });
    setFailed(false);
    try {
      await sendChange({ do: "use-in-chat", app, threadId, on });
      await apps.refetch();
    } catch {
      setFailed(true);
    }
    setPicked(null);
  }
  const items = (apps.data?.apps ?? []).map((app) => (picked?.app === app.id ? { ...app, on: picked.on } : app));
  const issue = chat.data;
  if (apps.data && !items.length && chat.data === null && !chat.error && !apps.error) return null;

  const row = (app: ThreadApp) => {
    const trailing = (
      <span className="relative z-10 flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        {app.on ? <Status app={app} addKey={() => navigate.toPluginPanel("home")} /> : <span>Off</span>}
        <Switch
          checked={app.on}
          aria-label={`Use ${app.name} in this chat`}
          disabled={picked !== null}
          onCheckedChange={(on) => void use(app.id, on)}
        />
      </span>
    );
    return place === "card" ? (
      <li className="list-none">
        <CardRow icon="Terminal" label={app.name} title={app.host} trailing={trailing} />
      </li>
    ) : (
      <InfoListRow leading={<Icon name="Terminal" aria-hidden />} name={app.name} title={app.host} trailing={trailing} />
    );
  };

  return (
    <InfoSection
      label="CLI Manager"
      count={items.filter((app) => app.on).length}
      trailing={
        <button type="button" className={`${LINK} px-1`} onClick={() => navigate.toPluginPanel("home")}>
          Manage
        </button>
      }
    >
      <div className="space-y-2 text-xs">
        {issue && (
          <div className="space-y-2 rounded-md border border-border bg-card p-3">
            <p className="flex items-center gap-2 font-medium">
              <Icon name="AlertTriangle" className="size-4 shrink-0 text-[var(--warning)]" aria-hidden />
              {verdict[issue.cause]}
            </p>
            <p>
              History shortened {issue.burst} times in 15 minutes. {advice[issue.cause]}
            </p>
            {issue.space && (
              <details>
                <summary className="mb-2 cursor-pointer rounded-sm text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring">
                  What took up space
                </summary>
                <Breakdown space={issue.space} />
              </details>
            )}
            {issue.cause === "mcp" && (
              <button className={LINK + " underline"} onClick={() => navigate.toPluginPanel("home")}>
                Review connections
              </button>
            )}
          </div>
        )}
        {(items.length > 0 || issue) && <ChatTokens threadId={threadId} />}
        {chat.error && <ReadStatus query={chat} what="chat space" />}
        <ReadStatus query={apps} what="apps" />
        {items.length > 0 && (
          <>
            <p className="px-2 text-muted-foreground">Choose the apps agents can use in this chat.</p>
            <InfoList items={items} getKey={(app) => app.id} renderItem={row} />
          </>
        )}
      </div>
      {failed && (
        <p role="alert" className="px-2 pt-1 text-xs text-destructive">
          Couldn't change that. Try again.
        </p>
      )}
    </InfoSection>
  );
}

// Keep the read inside the section body so a hidden section never requests a breakdown.
function ChatTokens({ threadId }: { threadId: string }) {
  const navigate = useBbNavigate();
  const { data } = useChatTokenUse(threadId);
  const top = data?.use?.groups[0];
  if (!data?.use?.tokens || !top) return null;
  return (
    <button
      type="button"
      className={LINK + " px-2 text-left"}
      onClick={() => navigate.toPluginPanel("home", { subPath: `tokens/${threadId}` })}
    >
      {amount(data.use.tokens)} tokens{data.reading.done ? "" : " so far"} · {groupNames[top.id]}{" "}
      {Math.round((100 * top.tokens) / data.use.tokens)}%
      <span className="sr-only"> in the last 30 days. View token use</span>{" "}
      <Icon name="ArrowUpRight" className="inline size-3" aria-hidden />
    </button>
  );
}

function Status({ app, addKey }: { app: ThreadApp; addKey: () => void }) {
  if (app.tools !== null) return <span>{numberOf(app.tools, "tool")}</span>;
  if (app.needsKey)
    return (
      <button type="button" aria-label={`Add a key for ${app.name}`} className={`${LINK} underline`} onClick={addKey}>
        Add key
      </button>
    );
  return (
    <a
      href={app.signInUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Sign in to ${app.name}`}
      className={`${LINK} underline`}
    >
      Sign in
    </a>
  );
}
