# CLI Manager for BB

Give your agents every tool in your apps without filling their chats, and pick for each app what asks you first. For
[BB](https://getbb.app).

[**Install from the Marketplace**](https://getbb.app/marketplace/cli-manager) · [Quick start](#install) · [Guide](docs/guide.md) · [What’s new](CHANGELOG.md) · [MIT](LICENSE)

[![Two apps on the CLI Manager page. Search Atlas asks only about risky things, and a sample app has full access. Loading all their tools would take about 365,066 tokens. CLI Manager’s own tools and guide take about 2,207.](screenshots/apps.png)](docs/guide.md)

## Why

Apps share their tools with agents through **MCP**, a standard way to connect the two. One app can have hundreds of
tools, and a chat may load them all before it starts. That fills the chat, which has room for a fixed number of
**tokens**: the small pieces of text a model reads.

Search Atlas alone has 785 tools, which take about 356,000 tokens. CLI Manager replaces them with two: one finds the
right tool, the other runs a short script that does the whole job. They take about 400 tokens, and only the result goes
into the chat. A guide of about 1,800 tokens is there for when an agent needs it.

| I want to… | Open |
| --- | --- |
| Connect Notion, Linear, Stripe or another app | [Install](#install) |
| Decide what agents may do without asking | [You pick what asks first](#you-pick-what-asks-first) |
| Approve a whole job at once | [One card for a whole job](#one-card-for-a-whole-job) |
| Stop a big app from filling my chats | [Keep the app, free up chat space](#keep-the-app-free-up-chat-space) |
| Find out where my tokens go | [See what eats your tokens](#see-what-eats-your-tokens) |

## Install

You need **BB 0.52 or later**. Open [CLI Manager in the Marketplace](https://getbb.app/marketplace/cli-manager) and install it.
Community plugins run with full access to your BB server, so review the source in BB’s install prompt.

1. Open **CLI Manager** in BB’s sidebar. If you already have an app there, press **Add app**.
2. Pick an app by name and press **Connect**. Sign in on the app’s own page, which opens in a new tab.
3. Try the example the page offers, or ask an agent anything about the app.

Once installed, agents handle the commands. If an app isn’t listed, enter its MCP address, and its key if it uses one.
[How sign-in works](docs/guide.md#how-sign-in-works)

Prefer a terminal? Run this on the machine with your BB server:

```sh
bb plugin install cli-manager@bb-community
```

## You pick what asks first

[![Four tools of a sample app. List deals and Draft email run freely, Send email asks you, and Delete contact is off.](screenshots/access.png)](docs/guide.md#what-asks-first)

Each app has one of three access levels:

| Access | What asks you |
| --- | --- |
| **Ask about everything** | Every tool, except the ones you let run freely. A new app starts here. |
| **Ask only about risky things** | Sending, publishing, deleting, spending, ads, giving someone access, passwords and running code. |
| **Full access** | Nothing, like a normal MCP connection. |

Any single tool can be set apart from that: **Runs freely**, **Asks you** or **Off**. This also works for one action
inside Composio or Zapier, such as `GMAIL_SEND_EMAIL`. Only you can loosen a rule. [The rules in full](docs/guide.md#what-asks-first)

## One card for a whole job

[![An approval card for six budget changes in Search Atlas. It lists each action with its exact input, above Approve once, Always allow and Don’t run.](screenshots/approve.png)](docs/guide.md#the-box-a-script-runs-in)

Say you ask: “Lower the budget of every campaign that spent last week without a sale.” The agent writes one short script.
It looks up your campaigns and finds the six that match. Those lookups may run freely, so nothing asks you. Then the six
changes come to you on one card, each with its exact input.

- **Approve once** runs those six and nothing else.
- **Always allow** runs them and lets every agent use that tool without asking from now on, with any input.
- **Don’t run** ends the script.

The script runs in a sealed box with no files, internet or keys. [See a real script](docs/guide.md#what-agents-run)

This is the idea behind Cloudflare’s [Code Mode](https://blog.cloudflare.com/code-mode/). It needs no Cloudflare account.
[How the box works](docs/guide.md#the-box-a-script-runs-in)

## Keep the app, free up chat space

[![A sample app before and after converting. Its 212 tools would take about 96,300 tokens. Afterwards it is in CLI Manager, asks about everything, and offers Undo conversion.](screenshots/convert.png)](docs/guide.md#converting-a-connection)

The page measures each of BB’s MCP connections and says which ones take too much room. **Convert** moves one here with
the login it already has. **Undo conversion** puts it back. [What changes when you convert](docs/guide.md#converting-a-connection)

**When to leave an app on MCP.** Small apps are fine there, and some MCP apps can show their own screens in a chat. CLI
Manager returns text only. Use it for an app with many tools, for jobs that take many calls, or where you want a say in
what runs.

## See what eats your tokens

[![Token use by connector. A sample connector called Parcel Desk was never used, and its description still cost 12.8 million tokens.](screenshots/tokens.png)](docs/guide.md#what-uses-your-tokens)

**Tokens** shows which skills, connectors, tools, commands and chats your Claude Code and Codex agents spend the most
on. It also finds the ones they load at every step and never use. Your messages stay on the machine they are on.

[![The token count of one chat, split by connectors, conversation, commands, instructions and skills. Beside it, a switch for each app.](screenshots/chat.png)](docs/guide.md#beside-the-chat)

Each chat shows its own count under the message box. Click it to see what used the tokens. Beside the chat, a switch
turns an app off for that chat.

## Good to know

- **It stops mistakes, not attacks.** An agent in BB also has a shell. A program with full access to your server could
  get around the card. [What the card can and can’t do](docs/guide.md#what-the-card-cant-stop)
- **“Risky” goes by an app’s own words**, so it can be wrong. Set a tool that must never run without you to **Asks
  you** or **Off**.
- **Some apps turn new clients away.** Slack, Figma and HubSpot only let in clients they have approved. The page says
  which ones it knows.
- **Only Claude Code and Codex report token use.** The totals are exact. How a total splits is a close estimate.
- **Logins** of apps you add are stored encrypted on your BB server. A converted app keeps its login in BB.

[All limits](docs/guide.md#limits)

## Development

```sh
npm ci
npm run typecheck
npm test
bb plugin build .
bb plugin publish --check
```

The tests use stand-ins and never contact a real app. [Where things are](docs/guide.md#files)

The pictures show the installed plugin with sample data. CLI Manager talks to apps through
[mcporter](https://github.com/steipete/mcporter).
