# CLI Manager for BB

Adds `bb cli-manager`, so agents can use apps with hundreds of tools without
loading them into every thread. It connects to each app's MCP address through
[mcporter](https://github.com/steipete/mcporter). Search Atlas is built in. Add
others with `bb cli-manager add`.

## What asks first

A tool runs at once only if somebody reviewed it and the app itself doesn't mark
it as needing confirmation or changing something. Reviewed means it is on a
built-in list, such as `lib/apps/search-atlas.ts`, or the user agreed to it
through `bb cli-manager allow`. Everything else shows an approval card, including
tools an app adds later. Adding and removing apps asks too.

BB lets an agent answer a card from its shell. So the card also fetches a
one-time code from a route that refuses the `bb` command, plain scripts and
other machines, and nothing runs without that code. This stops mistakes and
shortcuts. It does not stop a program with full access to this machine that sets
out to fake a browser or read the saved sign-ins. An app that is also connected
somewhere else, such as BB's MCP connections, can be used from there without this card.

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
- `components/thread-apps.tsx`, `lib/contract.ts`: the section beside the chat
- `lib/app-store.ts`, `lib/apps/`: the connected apps and what runs freely in each
- `lib/gate.ts`: why a tool asks
- `lib/sign-in.ts`: signing in through BB
- `lib/connection.ts`, `worker.mjs`: runs mcporter, one process per job, one private folder per app

## Checks

```sh
npm run typecheck
npm test
bb plugin build .
```

The tests use stand-ins in `tests/` and never contact a real app.
