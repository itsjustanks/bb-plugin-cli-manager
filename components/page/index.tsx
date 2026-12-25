import { experimental_useRpcQuery, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { rpcContract } from "@/lib/contract";
import { useOverview } from "./data";
import { Home } from "./home";
import { ReadStatus } from "./shared";
import { Tools } from "./tools";

// The rail mounts everywhere. Only opening the page should remember a sign-in address.
export function useWaitingBadge() {
  const { data: count } = experimental_useRpcQuery({ contract: rpcContract, method: "waiting", input: null });
  return count ? { count, label: `${count} ${count === 1 ? "request" : "requests"} waiting for you` } : null;
}

function appId(path: string) {
  const match = /^apps\/([^/]+)\/?$/.exec(path);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export function ManagerPage({ subPath }: { subPath: string }) {
  const overview = useOverview();
  const navigate = useBbNavigate();
  const id = appId(subPath);
  const app = overview.data?.apps.find((item) => item.id === id);
  return (
    <div
      key={subPath}
      className="h-full min-h-0 w-full overflow-y-auto px-4 py-6 text-sm text-foreground [overflow-wrap:anywhere] md:px-6 md:py-9"
    >
      <div className="@container mx-auto w-full max-w-4xl space-y-6">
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
      </div>
    </div>
  );
}
