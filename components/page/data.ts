// Everything the CLI Manager page reads and changes. The parts beside it only draw.
import { useEffect } from "react";
import { experimental_useRpcQuery as useRpcQuery } from "@get-bb/plugin-sdk/app";
import { CHANGE_URL, type Change } from "@/lib/change";
import { rpcContract } from "@/lib/contract";

/** Makes a change as the user. Resolves to a new app's id, or null. Throws with a message to show. */
export async function sendChange(change: Change): Promise<string | null> {
  const response = await fetch(CHANGE_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(change),
  });
  const body = (await response.json().catch(() => ({}))) as { id?: string | null; error?: string };
  if (!response.ok) throw new Error(body.error ?? `BB answered ${response.status}.`);
  return body.id ?? null;
}

/** The whole page's data. It refreshes itself after every change, whoever made it. */
export function useOverview() {
  const query = useRpcQuery({ contract: rpcContract, method: "overview", input: null });
  const isNew = query.data?.knowsAddress === false;
  useEffect(() => {
    if (isNew) void sendChange({ do: "remember-address" }).catch(() => {}); // signing in still explains itself
  }, [isNew]);
  return query;
}

export const useTools = (app: string) => useRpcQuery({ contract: rpcContract, method: "tools", input: { app } });
export const useTool = (app: string, tool: string) =>
  useRpcQuery({ contract: rpcContract, method: "tool", input: { app, tool } });

export const useHealth = () => useRpcQuery({ contract: rpcContract, method: "health", input: null });
export const useOutside = () => useRpcQuery({ contract: rpcContract, method: "outside", input: null });

export const useSavedKeys = () => useRpcQuery({ contract: rpcContract, method: "savedKeys", input: null });

// The server invalidates the token-use tag as more records arrive.
export const useTokenUse = (days: 7 | 30) => useRpcQuery({ contract: rpcContract, method: "tokenUse", input: { days } });
export const useChatTokenUse = (threadId: string) =>
  useRpcQuery({ contract: rpcContract, method: "chatTokenUse", input: { threadId } });
