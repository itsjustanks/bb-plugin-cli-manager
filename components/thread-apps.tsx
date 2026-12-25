// The CLI Manager section beside a chat: the connected apps, and a switch for
// each that turns it off for the agents in that chat.
import {
  experimental_Icon as Icon,
  experimental_InfoList as InfoList,
  experimental_InfoListRow as InfoListRow,
  experimental_InfoSection as InfoSection,
  experimental_ThreadContextCardRow as CardRow,
  experimental_useRpcMutation as useRpcMutation,
  experimental_useRpcQuery as useRpcQuery,
  useBbNavigate,
} from "@get-bb/plugin-sdk/app";
import { Switch } from "@/components/ui/switch";
import { rpcContract, type ThreadApp } from "@/lib/contract";

const LINK = "rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

export function ThreadApps({ threadId, place }: { threadId: string; place: "card" | "info" }) {
  const navigate = useBbNavigate();
  const { data } = useRpcQuery({ contract: rpcContract, method: "apps", input: { threadId } });
  const { mutate, error } = useRpcMutation({
    contract: rpcContract,
    method: "setOn",
    optimistic: (change, cache) =>
      cache.update("apps", { threadId: change.threadId }, ({ apps }) => ({
        apps: apps.map((app) => (app.id === change.app ? { ...app, on: change.on } : app)),
      })),
  });
  if (!data || data.apps.length === 0) return null;

  const row = (app: ThreadApp) => {
    const trailing = (
      <span className="relative z-10 flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        {app.on && <Status app={app} />}
        <Switch
          checked={app.on}
          aria-label={`Use ${app.name} in this chat`}
          onCheckedChange={(on) => void mutate({ threadId, app: app.id, on }).catch(() => {})} // `error` shows it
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
      count={data.apps.filter((app) => app.on).length}
      trailing={
        <button type="button" className={`${LINK} px-1`} onClick={() => navigate.experimental_toPluginManagement("cli-manager")}>
          Manage
        </button>
      }
    >
      <InfoList items={data.apps} getKey={(app) => app.id} renderItem={row} />
      {error && (
        <p role="alert" className="px-2 pt-1 text-xs text-destructive">
          Couldn't change that. Try again.
        </p>
      )}
    </InfoSection>
  );
}

function Status({ app }: { app: ThreadApp }) {
  if (app.tools !== null) return <span>{app.tools} tools</span>;
  return (
    <a href={app.signInUrl} target="_blank" rel="noreferrer" aria-label={`Sign in to ${app.name}`} className={`${LINK} underline`}>
      Sign in
    </a>
  );
}
