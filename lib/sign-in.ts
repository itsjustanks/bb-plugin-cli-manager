import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { App } from "./app-store";
import { ConnectionError, type connectTo } from "./connection";
import type { Tool } from "./gate";
import { signInPage } from "./sign-in-page";
import { messageOf } from "./text";

export const CALLBACK_PORT = 47_815;
const ROUTES = "/api/v1/plugins/cli-manager/http";
export const CALLBACK_PATH = `${ROUTES}/oauth/callback`;
export const PAGE_PATH = "/plugins/cli-manager/home";
const ATTEMPT_LIFETIME = 15 * 60_000;
/** How long the last page waits for the app's tools, so it can say whether it really worked. */
const PATIENCE = 20_000;

/** The app answered, but has no way for the user to sign in to it from here. */
class NoSignIn extends Error {}

/**
 * The user's link. It never expires: each visit starts a new sign-in. `new` is an
 * app from the directory, which is only added once the sign-in is done.
 */
export function signInLink(bbAddress: string, target: { app: string } | { new: string }, threadId: string | undefined): string {
  const query = new URLSearchParams({ ...target, ...(threadId ? { thread: threadId } : {}) });
  return `${bbAddress}${ROUTES}/sign-in?${query}`;
}

/**
 * Signs the user in to an app. Their link sends them to the app, which sends them
 * back to BB, which passes the answer to mcporter on this machine. One sign-in at
 * a time: a new one ends the last.
 */
export function serveSignIn(
  bb: BbPluginApi,
  options: {
    signal: AbortSignal;
    find: (target: { app: string | null; new: string | null }) => App | undefined;
    exampleFor: (app: App) => string | null;
    connect: (app: App) => ReturnType<typeof connectTo>;
    onTools: (app: App, tools: Tool[]) => void;
    /** The app answered, but doesn't let CLI Manager sign the user in. */
    onNoSignIn: (app: App) => void;
    tell: (threadId: string, text: string) => Promise<unknown>;
  },
): void {
  let current: { app: App; attempt: AbortController; result: Promise<Tool[]> } | undefined;

  /** Where to send the user, or the tools when the app works without a sign-in. */
  async function start(app: App, threadId: string | undefined): Promise<string | Tool[]> {
    current?.attempt.abort();
    const attempt = new AbortController();
    const connection = options.connect(app);
    return await new Promise<string | Tool[]>((resolve, reject) => {
      let isSent = false;
      const onAddress = (address: string) => {
        isSent = true;
        resolve(address);
      };
      // BB holds a converted app's login, and an app with a key has none, so neither signs in here.
      const signIn =
        app.through || app.key ? connection.listTools() : connection.signIn(ATTEMPT_LIFETIME, onAddress, attempt.signal);
      const result = signIn
        .catch(async (error: unknown) => {
          if (isSent || attempt.signal.aborted) throw error;
          // An app without a login can't sign anyone in, but it may simply work.
          return await connection.listTools().catch((reason: unknown) => {
            if (!(reason instanceof ConnectionError && reason.signedOut) || app.through || app.key) throw error;
            options.onNoSignIn(app);
            throw new NoSignIn(messageOf(error));
          });
        })
        .then((tools) => {
          options.onTools(app, tools);
          return tools;
        });
      current = { app, attempt, result };
      result
        .then(
          (tools) => {
            resolve(tools);
            if (threadId) void options.tell(threadId, `${app.name} is signed in. ${tools.length} tools are ready.`);
          },
          (error: unknown) => {
            reject(error);
            // The chat isn't told: the page says so, and the same link starts again.
            if (!attempt.signal.aborted && !options.signal.aborted) bb.log.warn(`sign-in to ${app.id} failed: ${messageOf(error)}`);
          },
        )
        .finally(() => {
          if (current?.attempt === attempt) current = undefined;
        });
    });
  }

  const link = { label: "Open CLI Manager", href: PAGE_PATH };
  const ready = (app: App, title: string, tools: Tool[]) =>
    signInPage({
      tone: "good",
      title,
      text: `${tools.length} ${tools.length === 1 ? "tool is" : "tools are"} ready for your agents. You can close this tab and go back to BB.`,
      example: options.exampleFor(app) ?? undefined,
      link,
    });
  const failed = (title: string, text: string) => signInPage({ tone: "bad", title, text, link });

  bb.http.route("GET", "/sign-in", async (context) => {
    const query = new URL(context.req.url).searchParams;
    const app = options.find({ app: query.get("app"), new: query.get("new") });
    if (!app) return context.html(failed("That app isn’t here any more", "Pick it again on the CLI Manager page."), 404);
    const threadId = /^thr_[a-z0-9]+$/.exec(query.get("thread") ?? "")?.[0];
    try {
      const answer = await start(app, threadId);
      return typeof answer === "string" ? context.redirect(answer, 302) : context.html(ready(app, `${app.name} is ready`, answer));
    } catch (error) {
      if (error instanceof NoSignIn)
        return context.html(
          failed(`${app.name} doesn’t offer a sign-in here`, `If ${app.name} gave you a key, add it on the CLI Manager page instead.`),
          502,
        );
      return context.html(
        failed(
          `Couldn’t open the ${app.name} sign-in`,
          `Open the link again to retry. (${messageOf(error)})`,
        ),
        502,
      );
    }
  });

  bb.http.route("GET", "/oauth/callback", async (context) => {
    const stale = failed("This sign-in ran out of time", "Nothing was connected. Go back to CLI Manager and try again.");
    if (!current) return context.html(stale, 400);
    const { app, result } = current;
    const query = new URL(context.req.url).search;
    const answer = await fetch(`http://127.0.0.1:${CALLBACK_PORT}${CALLBACK_PATH}${query}`).catch(() => null);
    if (new URLSearchParams(query).has("error"))
      return context.html(failed(`${app.name} didn’t sign you in`, "Nothing was connected. You can try again from CLI Manager."), 400);
    if (!answer?.ok) return context.html(stale, 400);

    let timer: NodeJS.Timeout | undefined;
    const slow = new Promise<null>((resolve) => (timer = setTimeout(resolve, PATIENCE, null)));
    try {
      const tools = await Promise.race([result, slow]);
      const title = `Signed in to ${app.name}`;
      if (tools) return context.html(ready(app, title, tools));
      const text = "BB is still reading its tools. You can close this tab. The app appears on the CLI Manager page when it is ready.";
      return context.html(signInPage({ tone: "good", title, text, link }));
    } catch (error) {
      return context.html(failed(`${app.name} didn’t finish the sign-in`, `Go back to CLI Manager and try again. (${messageOf(error)})`), 502);
    } finally {
      clearTimeout(timer);
    }
  });
}
