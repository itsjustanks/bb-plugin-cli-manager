# Changelog

## 0.7.0

- **Two built-in tools.** Agents search your apps with `cli_manager_find` and run a script with `cli_manager_code`, without a shell in between. Together they take about 400 tokens, and only chats with an app switched on get them. Chats that are open now get them the next time they start up. The command stays, and gives a long script more time.
- **Your answer goes straight back.** After you approve or refuse a card, the agent gets the result itself, not a note to go and look it up.
- **Fewer things sent twice.** When a script was cut off after it sent something, such as by a restart of BB, the agent sees what went out, and has to say so before the same script runs again.
- An agent that waits for a script now hears about it when a restart of BB ended that script.
- Two apps that have a tool by the same name are no longer mixed up when a script needs a reason for you.

## 0.6.0

- **Better search.** `find` ranks tools by how well they match, knows that "tracker" and "tracking" are one word, and marks the tools that change something.
- **Scripts from a file.** `code --file job.js` runs a longer script without quoting trouble, and `--data` hands it a file, such as a list or a picture.
- **Long answers are saved**, up to 4 million characters. Agents get the shape and work on the saved copy. Before, they were told to run the same call again.
- **Errors that help.** A wrong name comes with the closest ones, missing input says what the tool takes, and an app that lives in BB's MCP connections is named as one.
- A script that plainly calls a tool that asks is told to add its reason before anything runs, not halfway.
- A flag that deletes or sends by default now counts, even when the agent leaves it out.
- `list` answers at once from what it knows. `list --check` connects to every app.
- Cleaner labels in the marketplace pictures.

## 0.5.1

- A marketplace listing with pictures of each screen.
- A shorter README. The details moved to [the guide](docs/guide.md).

## 0.5.0

- Pick an access level for each app: **Ask about everything**, **Ask only about risky things** or **Full access**.
- Set any single tool to run freely, ask you or be off. This also works for one action inside Composio or Zapier.
- **Always allow** on the card lets the actions it names run freely from then on.
- Only you can loosen a rule. Agents can ask for more access with a card.

## 0.4.0

- Agents do a whole job in one short script with `bb cli-manager code`. It runs in a sealed box.
- CLI Manager reads the action inside a Composio or Zapier call, so a lookup can run while a change still asks.
- **Tokens** shows what your Claude Code and Codex agents spend the most on.
- Each chat shows its token count under the message box.

## 0.3.0

- Connect 23 well-known apps by name.
- Paste an app’s key on the page, or pick one from the Env Catalog plugin.
- After signing in, see whether it worked and a first request to try.

## 0.2.0

- **Convert** moves one of BB’s MCP connections here with one click, with the login it already has. **Undo conversion** puts it back.
- See which chats keep running out of room, and why.
- See web connections in Claude’s and Codex’s own settings on each machine.

## 0.1.0

- The first release: `bb cli-manager`, a page in the sidebar, approval cards and Search Atlas.
