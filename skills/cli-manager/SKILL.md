---
name: cli-manager
description: Use connected apps from the shell with `bb cli-manager`, starting with Search Atlas (SEO, keywords, rankings, backlinks, site audits, Google Ads and Meta ads, AI/LLM visibility, Google Business Profiles, content, digital PR). Use when a task needs Search Atlas or another app in CLI Manager, the user asks to connect an app that has many tools, or a chat keeps compacting and you need to know if MCP tools are the cause.
---

# CLI Manager

One command for the user's connected apps. Tool lists stay out of your context
until you look something up.

```sh
bb cli-manager list                       # the apps, and whether each is signed in
bb cli-manager find <words> [--app <app>] # find a tool; shows whether it runs freely or asks
bb cli-manager show <app> <tool>          # what it does and its input
bb cli-manager run <app> <tool> --args '<json>'
bb cli-manager run <app> <tool> --args '<json>' --why "<one plain sentence>"   # for tools that ask
bb cli-manager result <id>                # the outcome of a request the user was asked about
```

You can also pipe one line of JSON (up to 16 KB) into `--args-stdin`.

## Approval

Reviewed lookups run at once. Everything else shows the user a card, and runs
only if they press **Approve once**. That covers anything that may spend
credits, contact people or change something, and any tool nobody has reviewed.

- Write `--why` for a busy reader: what will happen, and what it costs or changes if you know.
- "Not run yet" means the card is still open. Don't run it again. You get a message in the thread when the user answers.
- If the user says no, stop. Don't retry, reword it, or look for another way to do it.
- "Check <app> before trying again" means the outcome is unknown. Look it up with a read tool first, since it may have worked.
- Never answer the card yourself. An answer that doesn't come from the user's card runs nothing.
- Don't reach the same app another way to skip the card.
- "The user switched <app> off in this thread" means don't use it here. Tell them if the task needs it.

## Apps

- `bb cli-manager sign-in <app>` gives you a link that doesn't expire. Give it to the user and end your turn. A message arrives when they are done. It also connects well-known apps that aren't here yet, such as `linear`, `notion` or `stripe`. An unknown name lists them all.
- `bb cli-manager add <short-name> <https address> --name "<Name>" --why "..."` connects an app that has an MCP address. The user approves it. Every tool in a new app asks first. If the app needs an API key, the user pastes it on the CLI Manager page. Never ask for a key in the chat.
- `bb cli-manager check` measures BB's MCP connections, and lists chats that keep running out of room with the cause. Use it when the user asks why a chat keeps compacting, or which connections to convert.
- `bb cli-manager convert <connection> --why "..."` moves one of BB's MCP connections here, with the login it has. The user approves it. Only offer it when `check` says "convert": it doesn't help a chat whose conversation is what fills it.
- `bb cli-manager allow <app> <tool>... --why "..."` asks the user to let lookups run freely. Read each tool with `show` first, and only offer ones that change nothing and cost nothing.
- `bb cli-manager ask-first <app> <tool>...` makes tools ask again, at once.
- `bb cli-manager remove <app> --why "..."` signs out and forgets the app. A converted one goes back to BB's MCP connections. The user approves it.

The user can also do all of this on the CLI Manager page in BB's sidebar, which
lists every tool and has a switch for whether it runs freely.

If an app has a good command of its own, such as `gh`, `vercel`, `supabase` or
`cio`, use that instead.
