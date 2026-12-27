Apps share their tools with agents through MCP, a standard way to connect the two. One
app can have hundreds of tools, and a chat may load them all before it starts. Search
Atlas alone has 785, which take about 356,000 tokens, the small pieces of text a model
reads. CLI Manager replaces them with two small ones, about 400 tokens. An agent looks up
only the tools it needs, does the job in one short script, and only the result goes into
the chat.

## What you get

- **Connect by name.** Pick Notion, Linear, Stripe or another well-known app,
  sign in on its own page, and it is ready. You never type a command: agents do.
- **One script, not fifty calls.** Agents write a few lines of code that use the
  tools in every app you connect. It runs in a sealed box with no files, internet
  or keys.
- **One card for a batch.** If a script wants to pause 20 campaigns, you see one
  card that lists all 20, not 20 cards.
- **A page in the sidebar.** See your apps, how much chat space the command
  saves, every tool, and what agents have asked you to approve.
- **MCP to command in one click.** The page measures BB’s MCP connections and says
  which take too much chat space. **Convert** moves one here with the login it
  already has. **Undo conversion** puts it back.
- **A check on your chats.** See which chats keep running out of room, and whether
  the cause is loaded tools, the setup or the conversation itself.
- **See what uses your tokens.** A page shows which skills, connectors, tools and
  chats your Claude and Codex agents spend the most on, and which skills they load
  at every step and never use. Each chat also shows its count under the message box.
  Your messages stay on the machine they are on.
- **You decide what asks you.** For each app, pick **Ask about everything**, **Ask only
  about risky things** or **Full access**, which works like a normal MCP connection.
  Set any tool apart: runs freely, asks you, or off. A new app starts by asking.
- **Cards you can read.** A card shows what will run, with the exact input. **Approve
  once** runs only that. **Always allow** also lets every agent use that tool without
  asking from then on, with any input.
- **It looks inside Composio and Zapier.** These run hundreds of apps through a few
  tools. CLI Manager reads the action in each call, so reading your email can run at
  once while sending one still asks.
- **A switch in each chat.** Turn an app off for one chat, beside BB’s own
  connections.

Search Atlas is built in, with its lookups already reviewed.

## Good to know

- An app you convert keeps its login in BB, which gives CLI Manager a pass for an
  hour at a time. For an app you add here, you sign in once or paste its key, and
  that is stored encrypted on your BB server. If you use the Env Catalog plugin,
  you can pick a saved key instead.
- An app you add by address needs https.
- Some apps, such as Slack and Figma, only let in clients they have approved, so
  signing in to them from here fails.
- What counts as risky goes by an app’s own words, so it can be wrong. Set a tool that
  must never run without you to **Asks you** or **Off**.
- The card stops mistakes and shortcuts. It can’t stop a program with full access
  to your BB server that sets out to get around it.
- An app that is also on in BB’s MCP connections can still be used from there
  without a card. The page tells you when that is the case.
