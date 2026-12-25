# CLI Manager for BB

Apps share their tools with agents through MCP. One app can have hundreds, and a
chat may load them all before it starts. CLI Manager turns your apps into one
command, `bb cli-manager`, so agents look up only the tool they need. Anything
that isn't a reviewed lookup asks you first.

As an example, loading all 785 Search Atlas tools takes about 356,000 tokens. The
guide that replaces them takes under 800. The page shows the figures for your own apps.

## Install

```sh
bb plugin install 'git:https://github.com/itsjustanks/bb-plugin-cli-manager.git@>=0.1.0 <1.0.0'
```

Then open **CLI Manager** in BB's sidebar and connect an app. Search Atlas is
built in. For others, pick one of BB's MCP connections or enter an MCP address.

The plugin runs with full access to your BB server, as every BB plugin does.

## What agents run

```sh
bb cli-manager find keywords
bb cli-manager show searchatlas ppc_list_keywords
bb cli-manager run searchatlas ppc_list_keywords --args '{…}'
```

A bundled skill explains the rest to them. The plugin talks to apps through
[mcporter](https://github.com/steipete/mcporter).

## CLI Manager or MCP connections?

- **CLI Manager** suits apps with many tools, or ones that can spend money,
  contact people or change something.
- **BB's MCP connections** suit apps with a few tools, ones that need a key, or
  ones for a single project. Agents use these without a card.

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

- Apps need an https MCP address, and a sign-in page or no login. API keys aren't supported yet.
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
- `lib/sign-in.ts`: signing in through BB
- `lib/connection.ts`, `worker.mjs`: runs mcporter, one process per job, one private folder per app

## Checks

```sh
npm run typecheck
npm test
bb plugin build .
bb plugin publish --check
```

The tests use stand-ins in `tests/` and never contact a real app.
