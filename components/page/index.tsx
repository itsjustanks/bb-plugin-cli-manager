import { experimental_useRpcQuery, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { rpcContract } from "@/lib/contract";
import { useOverview } from "./data";
import { Home } from "./home";
import { ReadStatus } from "./shared";
import { TokenPage, Period } from "./tokens";
import { Tools } from "./tools";

// The rail mounts everywhere. Only opening the page should remember a sign-in address.
export function useWaitingBadge() {
  const { data: count } = experimental_useRpcQuery({ contract: rpcContract, method: "waiting", input: null });
  return count ? { count, label: `${count} ${count === 1 ? "request" : "requests"} waiting for you` } : null;
}

function routeId(path: string) {
  const match = /^(?:apps|tokens)\/([^/]+)\/?$/.exec(path);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export function ManagerPage({ subPath, experimental_search }: { subPath: string; experimental_search?: string }) {
  const navigate = useBbNavigate();
  const tokens = /^tokens(?:\/|$)/.test(subPath);
  const id = routeId(subPath);
  const days = new URLSearchParams(experimental_search).get("days") === "30" ? 30 : 7;
  return (
    <div
      key={subPath}
      className="h-full min-h-0 w-full overflow-y-auto px-4 py-6 text-sm text-foreground [overflow-wrap:anywhere] md:px-6 md:py-9"
    >
      <div className="@container mx-auto w-full max-w-4xl space-y-6">
        {(tokens || !subPath) && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <nav aria-label="CLI Manager" className="flex rounded-lg bg-muted p-0.5">
              {["Apps", "Tokens"].map((label) => {
                const active = tokens === (label === "Tokens");
                return (
                  <Button
                    key={label}
                    size="sm"
                    variant="ghost"
                    aria-current={active ? "page" : undefined}
                    className={active ? "bg-card shadow-sm hover:bg-card" : "text-muted-foreground"}
                    onClick={() =>
                      label === "Apps"
                        ? navigate.toPluginPanel("home")
                        : navigate.toPluginPanel("home", { subPath: "tokens", experimental_search })
                    }
                  >
                    {label}
                  </Button>
                );
              })}
            </nav>
            {tokens && !id && <Period days={days} />}
          </div>
        )}
        {tokens ? <TokenPage threadId={id} days={days} /> : <Apps subPath={subPath} />}
      </div>
    </div>
  );
}

function Apps({ subPath }: { subPath: string }) {
  const overview = useOverview();
  const navigate = useBbNavigate();
  const id = routeId(subPath);
  const app = overview.data?.apps.find((item) => item.id === id);
  return (
    <>
      <ReadStatus query={overview} what="your apps" />
      {overview.data &&
        (!subPath ? (
          <Home data={overview.data} />
        ) : (
          <>
            <Button
              variant="ghost"
              size="sm"
              className="-ml-3 text-muted-foreground"
              onClick={() => navigate.toPluginPanel("home")}
            >
              <Icon name="ArrowRight" className="rotate-180" aria-hidden /> Back to your apps
            </Button>
            {app ? <Tools app={app} /> : <h1 className="text-lg font-semibold">This app isn’t in CLI Manager.</h1>}
          </>
        ))}
    </>
  );
}
