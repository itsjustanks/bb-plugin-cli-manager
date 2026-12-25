# CLI Manager for BB

Apps share their tools with agents through MCP. One app can have hundreds, and a
chat may load them all before it starts. CLI Manager turns your apps into one
command, `bb cli-manager`, so agents look up only the tool they need. Anything
that isn't a reviewed lookup asks you first.

As an example, loading all 785 Search Atlas tools takes about 356,000 tokens. The
guide that replaces them takes under 800. The page shows the figures for your own apps.

## Install

```sh
bb plugin install 'git:https://github.com/itsjustanks/bb-plugin-cli-manager.git@>=0.3.0 <1.0.0'
```

Then open **CLI Manager** in BB's sidebar and connect an app. You never type a
command yourself: agents do that.

1. Pick an app by name, such as Notion, Linear or Stripe, and press **Connect**.
2. Sign in on the app's own page. It opens in a new tab.
3. Try the example the page offers, or ask an agent anything about the app.

For an app that isn't listed, enter its MCP address, and its key if it uses one.
You can also convert one of BB's MCP connections.

The plugin runs with full access to your BB server, as every BB plugin does.

## What agents run

```sh
bb cli-manager find keywords
bb cli-manager show searchatlas ppc_list_keywords
bb cli-manager run searchatlas ppc_list_keywords --args '{…}'
bb cli-manager check
```

A bundled skill explains the rest to them. The plugin talks to apps through
[mcporter](https://github.com/steipete/mcporter).

## CLI Manager or MCP connections?

- **CLI Manager** suits apps with many tools, or ones that can spend money,
  contact people or change something.
- **BB's MCP connections** suit apps with a few tools, or ones for a single
  project. Agents use these without a card.

The page measures each of BB's MCP connections and says which to convert: those
that take 20,000 tokens or more, a tenth of a 200,000-token chat.

## Converting a connection

**Convert** moves one of BB's MCP connections here:

1. It switches the connection off in every project, so chats stop loading its tools.
2. It leaves the connection itself on, because that is how CLI Manager reaches it.
3. It reads the tool list. If that fails, everything goes back as it was.

Every tool asks first until you allow it. If the app says some tools only look
things up, the page offers to allow those in one go. **Undo conversion** puts the
old project settings back. Projects made later are switched off too, when their
first chat starts, so that one chat may still load the tools.

A connection that belongs to one project can't be converted. One you never signed
in to is added as a new app instead, and you sign in to it here.

## How sign-in works

- **An app you converted** keeps its login or key in BB. BB gives CLI Manager a
  pass for an hour at a time. The pass stays in memory and is never saved. CLI
  Manager never sees the login, so there is nothing to sign in to again.
- **An app you added** has you sign in once, on the app's own page. That login is
  stored encrypted on your BB server, in a folder of its own.
- **An app with a key** takes the key you paste on the page. CLI Manager tries it
  first and saves nothing if the app turns it down. It is stored encrypted, sent
  only to that app, and never shown to agents. Only you can add one, on the page.
- **A key in Env Catalog** can be picked by name, if you use that plugin. CLI
  Manager reads it each time and keeps no copy, so a key you change there works
  here too. Protected entries can't be used. Agents can read ordinary Env Catalog
  entries themselves, and could then skip the card, so paste a key that can spend
  money here instead.

## Chats that run out of room

An agent makes room in a full chat by compacting it: older messages become a
summary. When that happens three or more times within 15 minutes, the chat is
going in circles. The page lists such chats from the last 7 days with what filled
them: the conversation, loaded MCP tools, or the setup every chat starts with.
Converting helps only with loaded tools. A chat in trouble in the last six hours
also shows this beside it.

## What asks first

A tool runs at once only if somebody reviewed it and the app itself doesn't mark
it as needing confirmation or changing something. Reviewed means it is on a
built-in list, such as `lib/apps/search-atlas.ts`, or the user agreed to it, on
the page or through `bb cli-manager allow`. Everything else shows an approval
card, including tools an app adds later. An agent that adds or removes an app
asks too.

BB lets an agent answer a card from its shell. So the card also fetches a
one-time code from a route that refuses the `bb` command, plain scripts and
other machines, and nothing runs without that code. Changes made on the page go
through the same check. This stops mistakes and shortcuts. It does not stop a
program with full access to this machine that sets out to fake a browser or read
the saved sign-ins. An app that is also connected somewhere else, such as BB's
MCP connections, can be used from there without this card.

## Beside the chat

Each chat has a CLI Manager section under BB's MCP connections, and in the Info
tab. It lists the apps, offers a sign-in when one is needed, and has a switch
that turns an app off in that chat. The switch keeps an agent on track. It is
not a lock like the approval card.

## Limits

- An app you add by address needs https, and a sign-in page, a key or no login.
- Some apps, such as Slack, Figma and HubSpot, only let in clients they have approved, so signing in to them from here fails. The page says which ones it knows.
- The page also lists connections in the agents' own settings on each machine, such as Claude's and Codex's. It can add those here, but not switch the originals off. It shows the command that does.
- One sign-in at a time. A new link ends the last one.

## Files

- `server.ts`: starts it, with the built-in apps
- `lib/plugin.ts`: the command
- `lib/approvals.ts`, `app.tsx`: the card, and what happens after an answer
- `lib/page.ts`, `lib/change.ts`, `components/page/`: the page in the sidebar
- `components/thread-apps.tsx`: the section beside the chat
- `lib/contract.ts`: what the screens read
- `lib/from-user.ts`: tells the user's browser from an agent
- `lib/app-store.ts`, `lib/apps/`: the connected apps and what runs freely in each
- `lib/gate.ts`: why a tool asks
- `lib/sign-in.ts`, `lib/sign-in-page.ts`: signing in through BB, and the page it ends on
- `lib/directory.ts`: the apps you can pick by name
- `lib/app-key.ts`, `lib/env-catalog.ts`: apps that use a key
- `lib/bb-mcp.ts`, `lib/convert.ts`: BB's own MCP connections, what to do about each, and moving them here and back
- `lib/chat-health.ts`: which chats keep running out of room, and why
- `lib/connection.ts`, `worker.mjs`: runs mcporter, one process per job, one private folder per app

## Checks

```sh
npm run typecheck
npm test
bb plugin build .
bb plugin publish --check
```

The tests use stand-ins in `tests/` and never contact a real app.
