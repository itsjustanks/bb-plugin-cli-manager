// What a text in an agent's records is called on the page.
import { key, type Entries, type Key } from "./ledger";

export const PROMPTS = key("talk", "Prompts and messages");
export const SUMMARIES = key("talk", "Summaries of older messages");
export const WRITTEN = key("talk", "Scripts and requests it wrote");
export const THINKING = key("talk", "Thinking");
export const REPLIES = key("talk", "Replies");
export const REMINDERS = key("talk", "Reminders");
export const SYSTEM = key("setup", "System prompt");
export const FROM_BB = key("setup", "BB's own instructions");
/** The tools an agent runs commands, opens files and loads skills with. Their uses count as the command or skill. */
export const BASICS = key("tools", "Commands, files and skills");

const FILES = key("work", "Files opened");
const EDITS = key("work", "Edits");
const SEARCHES = key("work", "Searches in files");
const IMAGES = key("work", "Images it looked at");
export const NOTHING_RUN = key("work", "Shell setup");
const WORK: Record<string, Key> = {
  Read: FILES,
  Edit: EDITS,
  MultiEdit: EDITS,
  Write: EDITS,
  NotebookEdit: EDITS,
  FileChange: EDITS,
  apply_patch: EDITS,
  Grep: SEARCHES,
  Glob: SEARCHES,
  view_image: IMAGES,
  ImageView: IMAGES,
};
const SHELLS = new Set(["Bash", "BashOutput", "exec_command", "shell", "shell_command", "local_shell", "write_stdin", "exec", "wait"]);

export const skillName = (name: string) => name.replace(/^bb-global-skills:/, "");
export const skill = (name: string) => key("skills", skillName(name));

/** The skill whose folder a path or a command touches. */
function skillIn(text: string): Key | null {
  const name = /skills\/([\w.-]+)\/(?:SKILL\.md|references|scripts)/.exec(text)?.[1];
  return name ? skill(name) : null;
}

/** A connection's tools are `mcp__<connection>__<tool>`. BB passes its connections on to Claude as `mcp__bb__<connection>__<tool>`. */
export function connection(name: string): Key | null {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [];
  if (!server || !tool) return null;
  if (server === "bb") return key("apps", tool.split("__")[0]!);
  return /^bb[-_]bridge$/.test(server) ? key("tools", tool) : key("apps", server);
}

/** The same tool goes by other names in the list and when it is used. */
const SAME: Record<string, string> = {
  WebSearch: "Web search",
  web__run: "Web search",
  "web.search": "Web search",
  image_gen__imagegen: "Image generation",
};
const toolName = (name: string): Key => connection(name) ?? key("tools", SAME[name] ?? name);

/** The name of a tool in the list an agent carries, whether it is used or not. */
export function listedTool(name: string): Key {
  return SHELLS.has(name) || name in WORK || name === "Skill" ? BASICS : toolName(name);
}

/** Words in front of a command, some with options of their own. */
const IN_FRONT = new Set("then else do if while until ! { ( timeout time env sudo nice nohup exec command".split(" "));
/** Commands that do nothing worth naming. */
const PLAIN = new Set("cd set export umask source . pwd echo printf true false sleep date mkdir test for fi done esac case trap unset eval local read return exit wait".split(" "));
const WITH_SUBCOMMAND = new Set(["bb", "gh", "git", "npm", "pnpm", "vercel", "supabase"]);
const LONGEST_COMMAND = 3_000;

function appIn(command: string, apps: Record<string, string>): Key | null {
  const [, does, app] = /\bbb cli-manager (run|find|code)\s+(\S+)?/.exec(command) ?? [];
  if (!does) return null;
  if (does === "run" && app && /^[a-z]/.test(app)) return key("apps", `cli:${app}`);
  return does === "code" ? appInScript(command, apps) : null;
}
function appInScript(script: string, apps: Record<string, string>): Key | null {
  const id = Object.entries(apps).find(([name]) => script.includes(`${name}.`))?.[1];
  return id ? key("apps", `cli:${id}`) : null;
}

/** Leaves out quoted text and text a command is fed, so no line of a message is taken for a program. */
const withoutText = (command: string) =>
  command.replace(/(?<!<)<<-?(?!<)\s*(['"]?)(\w+)\1[\s\S]*?(?:\n\s*\2\b|$)/g, " ").replace(/'[^']*(?:'|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)/g, "_");

/** What a shell command ran: an app, a skill's script, or the first program in it that does something. */
export function command(text: string, apps: Record<string, string> = {}): Key {
  const start = text.slice(0, LONGEST_COMMAND);
  const known = appIn(start, apps) ?? skillIn(start);
  if (known) return known;
  for (const part of withoutText(start).split(/\n|&&|\|\||;/)) {
    const words = part.trim().split(/\s+/);
    while (words[0] && (/^\w+=/.test(words[0]) || IN_FRONT.has(words[0]))) {
      words.shift();
      while (words[0] && /^(?:-|\d+[smh]?$)/.test(words[0])) words.shift();
    }
    const program = words[0]?.split("/").pop() ?? "";
    if (!/^[a-z][\w.-]{0,23}$/i.test(program) || PLAIN.has(program)) continue;
    const next = words[1] ?? "";
    return key("work", WITH_SUBCOMMAND.has(program) && /^[a-z][\w:-]{0,23}$/i.test(next) ? `${program} ${next}` : program);
  }
  return NOTHING_RUN;
}

/** What a call to a tool was for. */
export function called(name: string, input: unknown, apps: Record<string, string>): Key {
  const given = (input ?? {}) as { command?: unknown; cmd?: unknown; skill?: unknown; file_path?: unknown; name?: unknown; script?: unknown };
  if (name === "Skill") return skill(String(given.skill ?? "unnamed"));
  if (SHELLS.has(name)) return command(String(given.command ?? given.cmd ?? ""), apps);
  if (name in WORK) return skillIn(String(given.file_path ?? "")) ?? WORK[name]!;
  const tool = toolName(name);
  // BB's tool for calling a connection whose own tools the agent doesn't carry.
  if (tool === key("tools", "bb_mcp_call_tool") && typeof given.name === "string") return key("apps", given.name.split("__")[0]!);
  if (tool === key("tools", "cli_manager_code") && typeof given.script === "string") return appInScript(given.script, apps) ?? tool;
  return tool;
}

/** The names in a list of skills or tools written as "- name: description" lines. */
export function listed(text: string, name: (name: string) => Key): Entries {
  const entries: Entries = [];
  for (const line of text.split("\n")) {
    const found = /^- ([\w.:-]+)(?::? |:?$)/.exec(line)?.[1];
    if (found) entries.push([name(found.replace(/:$/, "")), line.length + 1]);
    else if (entries.length > 0) entries.at(-1)![1] += line.length + 1;
  }
  return entries;
}

export const fileName = (path: string) => path.split(/[\\/]/).pop() || "Instructions";

/** BB puts its plugins' instructions into the agent's setup, each under a heading with the plugin's name. */
export function setupParts(text: string, start: Key = SYSTEM): Entries {
  const heading = /^The following (?:\w+ )?instructions come from (?:the BB plugin "([^"\n]+)"|([^\s:]+))/gm;
  const entries: Entries = [];
  let from = 0;
  let name = start;
  for (const match of text.matchAll(heading)) {
    if (match.index > from) entries.push([name, match.index - from]);
    name = key("setup", match[1] ? `BB plugin: ${match[1]}` : fileName(match[2]!));
    from = match.index;
  }
  if (text.length > from) entries.push([name, text.length - from]);
  return entries;
}
