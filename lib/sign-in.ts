import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { App } from "./app-store";
import type { connectTo } from "./connection";
import type { Tool } from "./gate";
import { messageOf } from "./text";

export const CALLBACK_PORT = 47_815;
const ROUTES = "/api/v1/plugins/cli-manager/http";
export const CALLBACK_PATH = `${ROUTES}/oauth/callback`;
const ATTEMPT_LIFETIME = 15 * 60_000;

/** The user's link. It never expires: each visit starts a new sign-in. */
export function signInLink(bbAddress: string, app: App, threadId: string | undefined): string {
  const query = new URLSearchParams({ app: app.id, ...(threadId ? { thread: threadId } : {}) });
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
    findApp: (id: string) => App | undefined;
    connect: (app: App) => ReturnType<typeof connectTo>;
    onTools: (app: App, tools: Tool[]) => void;
    tell: (threadId: string, text: string) => Promise<void>;
  },
): void {
  let current: { app: App; attempt: AbortController } | undefined;

  /** Where to send the user, or null when the app works without a sign-in. */
  async function start(app: App, threadId: string | undefined): Promise<string | null> {
    current?.attempt.abort();
    const attempt = new AbortController();
    current = { app, attempt };
    const connection = options.connect(app);
    return await new Promise<string | null>((resolve, reject) => {
      let isSent = false;
      // BB holds a converted app's login, so there is nothing to sign in to here.
      const signIn = app.through
        ? () => connection.listTools()
        : (onAddress: (address: string) => void) => connection.signIn(ATTEMPT_LIFETIME, onAddress, attempt.signal);
      const onAddress = (address: string) => {
        isSent = true;
        resolve(address);
      };
      signIn(onAddress)
        .catch(async (error: unknown) => {
          if (isSent || attempt.signal.aborted) throw error;
          // An app without a login can't sign anyone in, but it may simply work.
          return await connection.listTools().catch(() => {
            throw error;
          });
        })
        .then(
          (tools) => {
            options.onTools(app, tools);
            resolve(null);
            if (threadId) void options.tell(threadId, `${app.name} is signed in. ${tools.length} tools are ready.`);
          },
          (error: unknown) => {
            reject(error);
            // Nobody is told: the page says so, and the same link starts again.
            if (!attempt.signal.aborted && !options.signal.aborted) bb.log.warn(`sign-in to ${app.id} failed: ${messageOf(error)}`);
          },
        )
        .finally(() => {
          if (current?.attempt === attempt) current = undefined;
        });
    });
  }

  const page = (text: string) =>
    `<!doctype html><meta name="viewport" content="width=device-width"><title>CLI Manager</title><p>${escapeHtml(text)}</p>`;

  bb.http.route("GET", "/sign-in", async (context) => {
    const query = new URL(context.req.url).searchParams;
    const app = options.findApp(query.get("app") ?? "");
    if (!app) return context.html(page("CLI Manager doesn't have that app any more."), 404);
    const threadId = /^thr_[a-z0-9]+$/.exec(query.get("thread") ?? "")?.[0];
    try {
      const address = await start(app, threadId);
      return address ? context.redirect(address, 302) : context.html(page(`${app.name} is ready. You can close this tab.`));
    } catch (error) {
      return context.html(page(`Couldn't start the ${app.name} sign-in. Open the link again to retry. ${messageOf(error)}`), 502);
    }
  });

  bb.http.route("GET", "/oauth/callback", async (context) => {
    const stale = page("This sign-in ran out of time. Open the link in your BB chat again.");
    if (!current) return context.html(stale, 400);
    const { name } = current.app;
    const query = new URL(context.req.url).search;
    const answer = await fetch(`http://127.0.0.1:${CALLBACK_PORT}${CALLBACK_PATH}${query}`).catch(() => null);
    return answer?.ok ? context.html(page(`Signed in to ${name}. You can close this tab.`)) : context.html(stale, 400);
  });
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
