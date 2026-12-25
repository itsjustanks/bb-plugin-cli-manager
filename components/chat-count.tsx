// How many tokens a chat used, in the row under its message box. A click shows what used them.
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import * as Popover from "@radix-ui/react-popover";
import { useBbNavigate, useComposer, useSettings } from "@get-bb/plugin-sdk/app";
import { Button } from "@/components/ui/button";
import { usePortalScopeProps } from "@/lib/portal-scope";
import { useChatTokenUse } from "./page/data";
import { amount, GroupBars, longAmount, repeatReads } from "./page/token-details";

// BB's own markup, not an agreed one. If it changes, the count is only in the CLI Manager section.
const BOX = "[data-app-composer]";
const ROW = "[data-follow-up-composer-footer]";
const CIRCLE = ':scope > button[aria-label^="Context window"]';

/** BB mounts this in every chat's message box. It draws nothing there, but finds the row from it. */
export function ChatCount() {
  const { scope } = useComposer();
  const { values } = useSettings();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const shown = scope.kind === "thread" && values?.tokenCount !== false;
  const spot = useSpotBelow(shown ? anchor : null);
  if (!shown) return null;
  return (
    <span ref={setAnchor} hidden>
      {spot && createPortal(<Count key={scope.threadId} threadId={scope.threadId} />, spot)}
    </span>
  );
}

/** A place in that row, before the context circle. BB has none for plugins, so this puts it back when BB redraws the row. */
function useSpotBelow(anchor: HTMLElement | null): HTMLElement | null {
  const [spot, setSpot] = useState<HTMLElement | null>(null);
  const scope = usePortalScopeProps();
  useLayoutEffect(() => {
    const box = anchor?.closest(BOX);
    if (!box) return;
    const node = document.createElement("span");
    for (const name of ["data-bb-plugin-root", "data-bb-plugin"] as const) node.setAttribute(name, scope[name] ?? "");
    node.className = "inline-flex shrink-0 items-center";
    const place = () => {
      const group = box.querySelector(ROW)?.lastElementChild;
      // Once it is in the group it stays put, so it never trades places with another plugin's.
      if (group && node.parentElement !== group) group.insertBefore(node, group.querySelector(CIRCLE));
      setSpot(group ? node : null);
    };
    place();
    const redrawn = new MutationObserver(place);
    redrawn.observe(box, { childList: true, subtree: true });
    return () => {
      redrawn.disconnect();
      node.remove();
      setSpot(null);
    };
  }, [anchor]);
  return spot;
}

function Count({ threadId }: { threadId: string }) {
  const navigate = useBbNavigate();
  const scope = usePortalScopeProps();
  const { data } = useChatTokenUse(threadId);
  if (!data?.reading.done || !data.use) return null;
  const { use } = data;
  return (
    <Popover.Root>
      <Popover.Trigger
        className="group inline-flex cursor-pointer items-center outline-none max-md:px-1 max-md:pointer-coarse:min-h-11"
        aria-label={`${longAmount(use.tokens)} tokens used in this chat. Show what used them`}
        title="Tokens used in this chat"
      >
        <span className="inline-flex h-5 items-center gap-1 rounded-full bg-state-hover px-2 text-xs whitespace-nowrap tabular-nums group-focus-visible:ring-2 group-focus-visible:ring-ring">
          <b className="font-semibold">{amount(use.tokens)}</b>
          <span className="text-muted-foreground max-md:hidden">tokens</span>
          <span className="text-muted-foreground md:hidden">tok</span>
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          {...scope}
          side="top"
          align="end"
          sideOffset={6}
          collisionPadding={16}
          aria-label="What used the tokens"
          className="z-50 max-h-(--radix-popover-content-available-height) w-80 max-w-(--radix-popover-content-available-width) space-y-4 overflow-y-auto rounded-xl border border-border bg-popover p-4 text-sm text-popover-foreground shadow-lg outline-none"
        >
          <div className="space-y-1">
            <h2 className="font-semibold">{longAmount(use.tokens)} tokens in this chat</h2>
            <p className="text-xs text-muted-foreground">In the last 30 days. Each step counts the chat again.</p>
          </div>
          <GroupBars use={use} />
          <p className="text-xs text-muted-foreground">{repeatReads(use)}</p>
          <Popover.Close asChild>
            <Button
              size="sm"
              variant="outline"
              onClick={() => navigate.toPluginPanel("home", { subPath: `tokens/${threadId}` })}
            >
              See the details
            </Button>
          </Popover.Close>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
