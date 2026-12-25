import type { BbPluginApi } from "@get-bb/plugin-sdk";

type Context = Parameters<Parameters<BbPluginApi["http"]["route"]>[2]>[0];

/**
 * Whether a request comes from the user's BB screen. It refuses the `bb`
 * command, plain scripts and other machines, so an agent can't take the easy way
 * round the user. It does not stop a program that sets out to fake a browser.
 */
export function isFromUser(bb: BbPluginApi, context: Context): boolean {
  const header = (name: string) => context.req.header(name);
  const isAgent =
    Boolean(header("x-bb-cli") || header("x-bb-caller-thread") || header("x-bb-caller-thread-token")) ||
    bb.http.experimental_caller(context).kind === "machine";
  return Boolean(header("origin") && header("sec-fetch-mode")) && !isAgent;
}
