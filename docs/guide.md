# CLI Manager guide

The details behind the [README](../README.md): how a job runs, what asks you first, where logins are kept and what
CLI Manager can't do.

- [What agents run](#what-agents-run)
- [The box a script runs in](#the-box-a-script-runs-in)
- [CLI Manager or MCP connections?](#cli-manager-or-mcp-connections)
- [Converting a connection](#converting-a-connection)
- [How sign-in works](#how-sign-in-works)
- [Chats that run out of room](#chats-that-run-out-of-room)
- [What uses your tokens](#what-uses-your-tokens)
- [What asks first](#what-asks-first)
- [Beside the chat](#beside-the-chat)
- [Limits](#limits)
- [Files](#files)

## What agents run

A chat with an app switched on has two tools. `cli_manager_find` looks up what the app can
do, and `cli_manager_code` runs a script such as this one:

```js
const { rows } = await searchatlas.se_list_sites({ page_size: 50 });
const found = await Promise.all(rows.map(([id]) =>
  searchatlas.se_get_organic({ site_id: id, view: "keywords" })));
return found.map((page, i) => ({ site: rows[i][1], keywords: page.total_count }));
```

The same is there as a command, for agents that work in a shell:

```sh
bb cli-manager find organic keywords
bb cli-manager code --file report.js --data sites.json
```

- A search puts the closest tools first, shows the input they take, and marks the ones that
  change something.
- A script can get a file to work on, such as a list or a picture. It is read on the machine
  the agent works on.
- A chat gets the tools when its agent starts up. Until then it has the command.
- An answer over 20,000 characters is saved. The agent gets its shape, and picks what it
  needs from the saved copy without calling the app again.

This is the idea behind Cloudflare's [Code Mode](https://blog.cloudflare.com/code-mode/):
agents are better at writing code than at making tool calls one by one. It needs no
Cloudflare account here. `bb cli-manager run` is still there for a single call, and a
bundled skill explains the rest to agents. The plugin talks to apps through
[mcporter](https://github.com/steipete/mcporter).

## The box a script runs in

- It is [QuickJS](https://github.com/justjake/quickjs-emscripten), a separate JavaScript
  engine, in a process of its own. A script has no files, network, environment or Node,
  apart from the one file the agent hands it with `--data`.
  Where Node supports it, that process is also locked out of the rest of the machine.
- All a script can do is ask for a tool by name. The plugin outside the box decides, by
  the same rule as for a single call. Keys and logins never enter the box.
- Lookups run at once, four at a time, over one connection.
- When a script can't go on without you, everything it asks for in one app goes on **one
  card**, with each action and its exact input. **Approve once** runs those and nothing
  else, so a later action asks again. **Always allow** also lets the actions it names run
  freely from then on. A no ends the script.
- BB lets the agent go on with other work while a card is open. Your answer, or what came of
  it, goes back to it by itself.
- When a script was cut off after it sent something, such as by a restart, the agent sees
  what went out, and the same script doesn't run again that day unless the agent says it should.
- **Stop** in the chat ends a script the agent runs with its tool, and closes its card.
- A script may work for 10 minutes, not counting the time it waits for you, and make 500
  calls. Run with the tool, it has 4 minutes until its first card. A card shows at most 50 actions.

The box holds the script, not the agent. An agent in BB also has a shell of its own.

## CLI Manager or MCP connections?

- **CLI Manager** suits apps with many tools, jobs that take many calls, and apps where
  you want a say in what runs. With full access, it asks as little as MCP does.
- **BB's MCP connections** suit apps with a few tools, or ones for a single
  project. Agents use these without a card.

The page measures each of BB's MCP connections and says which to convert: those
that take 20,000 tokens or more, a tenth of a 200,000-token chat.

## Converting a connection

**Convert** moves one of BB's MCP connections here:

1. It switches the connection off in every project, so chats stop loading its tools.
2. It leaves the connection itself on, because that is how CLI Manager reaches it.
3. It reads the tool list. If that fails, everything goes back as it was.

Every tool asks first until you let it run freely, or give the app
[more access](#what-asks-first). If the app says some tools only look things up, the
page offers to allow those in one go. **Undo conversion** puts the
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

## What uses your tokens

**Tokens** on the page shows what your agents read in the last 7 or 30 days: which
skills, connectors, tools, commands and instructions, and which chats. Every chat also
has a page of its own. The whole chat is read again at each step, so one long text can
cost its size a hundred times over.

The same count is **under the message box** of each chat, before the context circle.
It keeps up while the agent works. Click it to see what used the tokens. To hide it,
switch off **Token count under the message box** in CLI Manager's settings.

- A skill or connector has two costs. Its **description** is read at every step, used
  or not. The other cost comes when it is **used**. The page also lists those that
  are never used.
- The figures come from the records Claude Code and Codex keep on each machine that is
  connected to BB. Other agents aren't counted.
- The totals are exact: the agents' records have the size of every request. How a
  request splits into parts is worked out from the length of each text, so a single
  line can be off by some percent. What can't be explained is shown as such.
- The records are read on the machine they are on. Only names and sizes leave it, never
  a message. Names include those of your skills, connectors, instruction files and
  the programs in commands, such as `git status`, without what they were given.
- Opening a chat reads only the records of that chat. The records of all chats are read
  only when you open the page. After that, only what is new is read.

## What asks first

You pick one of three for each app, on the page:

| Access | What asks you |
| --- | --- |
| **Ask about everything** | Every tool, except the ones you let run freely. A new app starts here. |
| **Ask only about risky things** | Sending, publishing, deleting, spending, ads, giving someone access, passwords and running code. Lookups, drafts and ordinary edits run freely. |
| **Full access** | Nothing, like a normal MCP connection. |

Every tool can be set apart from that: **Runs freely**, **Asks you** or **Off**. No
agent can use a tool that is off, in any chat. Your choice holds whatever the app's
access is.

Only you can loosen this, on the page or by approving a card. An agent can ask you with
`bb cli-manager access` or `bb cli-manager allow`. It can make things stricter by itself.

In an app that asks about everything, a lookup you allowed asks again if the app starts
to mark it as changing something. Search Atlas comes with a reviewed list of lookups,
in `lib/apps/search-atlas.ts`.

### Apps that run other apps

Composio, Zapier and similar reach many apps through a few tools. The tool's own
name says nothing about what a call does, so CLI Manager reads the action inside:

- **Ask about everything**: a lookup runs at once, after you have allowed lookups in that
  app. Its name and the app's own description must both say that it only looks something
  up. Everything else asks, including searches you pay for each time and anything unclear.
- **Ask only about risky things**: goes by the action's name, its input and its description.
- **Full access**: everything runs. If you set one action to ask or off, such as
  `GMAIL_SEND_EMAIL`, calls are read for that one. Tools that could run it unseen, such as
  a shell or a proxy, then ask too, and the card says why.
- **Several actions in one call** run at once only if every one of them may.
- You can set a single action by name, under the app's tools on the page.

These are rules about words, not a promise from the app. We ran them over Composio's
public lists. Of 14,958 actions from 82 apps, 6,266 count as lookups. Of 6,359 actions
from 29 common apps, about 1,890 count as risky. If an app describes an action wrongly,
the rule can be wrong too. For anything that must never run without you, set that tool
to **Asks you** or **Off**.

### What the card can’t stop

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
that turns an app off in that chat. Only you can turn it back on. The switch keeps an
agent on track, but one that sets out to could still use the app as another chat. To
keep a tool from every agent, set it to **Off** on the page.

## Limits

- An app you add by address needs https, and a sign-in page, a key or no login.
- Some apps, such as Slack, Figma and HubSpot, only let in clients they have approved, so signing in to them from here fails. The page says which ones it knows.
- The page also lists connections in the agents' own settings on each machine, such as Claude's and Codex's. It can add those here, but not switch the originals off. It shows the command that does.
- One sign-in at a time. A new link ends the last one.
- Restarting BB, or reloading this plugin, closes an open card. Nothing on it runs, and the agent has to ask again. An agent that waits for a script is told. One that waits for a single `run` isn't.

## Files

Paths start at the root of the repository.

- `server.ts`: starts it, with the built-in apps
- `lib/plugin.ts`: the command
- `lib/tools.ts`: the two tools
- `lib/approvals.ts`, `app.tsx`: the card, and what happens after an answer
- `lib/page.ts`, `lib/change.ts`, `components/page/`: the page in the sidebar
- `components/thread-apps.tsx`: the section beside the chat
- `lib/contract.ts`: what the screens read
- `lib/from-user.ts`: tells the user's browser from an agent
- `lib/app-store.ts`, `lib/apps/`: the connected apps, their access and your choices for single tools
- `lib/gate.ts`, `lib/risk.ts`: why a tool asks, and which ones are risky
- `lib/inside.ts`, `lib/lookup.ts`: decides about each call, reads the action inside one to an app such as Composio, and tells a lookup from the rest
- `lib/code.ts`: runs a script, and puts what it wants to do on a card
- `lib/box.ts`, `box.mjs`: the sealed box
- `lib/signature.ts`: how a script calls each tool
- `lib/sign-in.ts`, `lib/sign-in-page.ts`: signing in through BB, and the page it ends on
- `lib/directory.ts`: the apps you can pick by name
- `lib/app-key.ts`, `lib/env-catalog.ts`: apps that use a key
- `lib/bb-mcp.ts`, `lib/convert.ts`: BB's own MCP connections, what to do about each, and moving them here and back
- `lib/chat-health.ts`: which chats keep running out of room, and why
- `host/entry.ts`, `lib/use/`: reads the agents' records on each machine and counts what used the tokens
- `lib/token-use.ts`: adds up the machines and finds the chat for each record
- `components/chat-count.tsx`: the count under the message box
- `lib/connection.ts`, `worker.mjs`: runs mcporter, one process per job or script, one private folder per app

## Checks

```sh
npm run typecheck
npm test
bb plugin build .
bb plugin publish --check
```

The tests use stand-ins in `tests/` and never contact a real app.
