// Reads Codex's records: one line for each message, call, event and request.
import { add, clear, countUse, key, place, request, type Entries, type Key } from "./ledger";
import { IMAGE, lengthOf, type Log, type Reader, type ReadWith } from "./log";
import { BASICS, called, command, FROM_BB, listed, listedTool, NOTHING_RUN, PROMPTS, REMINDERS, REPLIES, setupParts, skill, SUMMARIES, SYSTEM, THINKING, WRITTEN } from "./names";

const PER_TOKEN = 3.9;
/** A summary is stored encrypted, and far longer than what the model reads. Measured over 630 of them. */
const PER_TOKEN_ENCRYPTED = 36;

interface Part {
  type?: string;
  text?: string;
}
interface Item {
  type?: string;
  role?: string;
  name?: string;
  call_id?: string;
  input?: unknown;
  arguments?: unknown;
  output?: unknown;
  content?: Part[];
  tools?: ToolSet[];
  encrypted_content?: string;
}
interface ToolSet {
  name?: string;
  description?: string;
  tools?: ToolSet[];
}
/** Something a script did. */
interface Done {
  type?: string;
  command?: string | string[];
  aggregated_output?: string;
  server?: string;
  tool?: string;
  arguments?: unknown;
  result?: { content?: unknown } | null;
  content_items?: unknown;
  kind?: string;
  query?: string;
  results?: unknown;
}
interface Line {
  type?: string;
  timestamp?: string;
  payload?: Item & {
    item?: Done;
    base_instructions?: { text?: string };
    dynamic_tools?: ToolSet[];
    replacement_history?: Item[];
    usage?: { input_tokens?: number; cached_input_tokens?: number; reasoning_output_tokens?: number };
  };
}

const tokens = (value: unknown) => lengthOf(value) / PER_TOKEN;

function sizeOfResult(output: unknown): number {
  if (!Array.isArray(output)) return tokens(output);
  return (output as Part[]).reduce((total, part) => total + (part.type === "input_image" ? IMAGE : tokens(part.text ?? "")), 0);
}

/** One tool can describe others: Codex's script tool has a section for each tool a script may call. */
function describedIn(tool: ToolSet): Entries {
  if (tool.tools) return tool.tools.flatMap(describedIn);
  const text = tool.description ?? "";
  const rest = lengthOf(tool) - text.length;
  const sections = [...text.matchAll(/^### `([\w.:-]+)`/gm)];
  if (sections.length === 0) return [[listedTool(tool.name ?? "unnamed"), rest + text.length]];
  return [
    [BASICS, rest + sections[0]!.index],
    ...sections.map((section, index): [Key, number] => [listedTool(section[1]!), (sections[index + 1]?.index ?? text.length) - section.index]),
  ];
}

const FILES = /^\s*(?:# AGENTS\.md instructions|<user_instructions>|<INSTRUCTIONS>)/;
const CONTEXT = /^\s*<environment_context>/;
/** Codex adds short notes all the time, such as the time or which commands still run. */
const NOTE = 1_000;

function said(log: Log, { role, content = [] }: Item, { keep }: ReadWith): void {
  const { ledger } = log;
  for (const { type, text = "" } of content) {
    if (type === "input_image") add(ledger, PROMPTS, IMAGE);
    else if (role === "assistant") log.said += tokens(text);
    else if (text.includes("<skills_instructions>")) place(ledger, "skills", listed(text, skill), PER_TOKEN, keep);
    else if (FILES.test(text)) add(ledger, key("setup", "AGENTS.md"), tokens(text));
    else if (CONTEXT.test(text)) add(ledger, SYSTEM, tokens(text));
    else if (role === "user") add(ledger, PROMPTS, tokens(text));
    else if (text.length < NOTE) add(ledger, REMINDERS, tokens(text));
    else {
      const parts = setupParts(text, FROM_BB);
      if (parts.length === 1) add(ledger, SYSTEM, tokens(text));
      else for (const [name, size] of parts) add(ledger, name, size / PER_TOKEN);
    }
  }
}

function did({ type = "", command: ran, aggregated_output, server, tool, arguments: given, result, content_items, kind = "", query, results }: Done, { apps }: ReadWith): Log["inside"][number] | null {
  if (type === "CommandExecution") {
    const text = Array.isArray(ran) ? (ran.at(-1) ?? "") : (ran ?? "");
    return { name: command(text, apps), given: tokens(text), back: tokens(aggregated_output) };
  }
  if (type === "McpToolCall") {
    return { name: called(`mcp__${server ?? "unnamed"}__${tool ?? "unnamed"}`, given, apps), given: tokens(given), back: sizeOfResult(result?.content) };
  }
  if (type === "DynamicToolCall") return { name: called(tool ?? "unnamed", given, apps), given: tokens(given), back: sizeOfResult(content_items) };
  if (type === "Extension" && !kind.startsWith("clock")) return { name: called(kind, {}, apps), given: tokens(query), back: tokens(results) };
  return type === "FileChange" || type === "ImageView" ? { name: called(type, {}, apps), given: 1, back: 1 } : null;
}

/** What a script did shares the size of the script and of its result. */
function share(log: Log, written: number, result: number): void {
  const given = log.inside.reduce((total, part) => total + part.given, 0) || 1;
  const back = log.inside.reduce((total, part) => total + part.back, 0) || 1;
  for (const part of log.inside) add(log.ledger, part.name, (written * part.given) / given + (result * part.back) / back);
  log.inside = [];
}

export const codex: Reader = {
  matters: (start) =>
    !start.includes('"type":"event_msg"') || (start.includes('"item_completed"') && /"type":"(?:CommandExecution|McpToolCall|DynamicToolCall|FileChange|ImageView|Extension)"/.test(start)),
  read(log, record, using) {
    const { type, timestamp, payload } = record as Line;
    if (!payload) return;
    const { ledger } = log;
    const at = Date.parse(timestamp ?? "") || ledger.lastAt;
    const tools = (sets: ToolSet[] | undefined) => place(ledger, "tools", (sets ?? []).flatMap(describedIn), PER_TOKEN, using.keep);

    if (type === "event_msg") {
      const part = did(payload.item ?? {}, using);
      if (!part) return;
      countUse(ledger, part.name, at);
      log.inside.push(part);
      return;
    }
    if (type === "session_meta") {
      place(ledger, "system", setupParts(payload.base_instructions?.text ?? ""), PER_TOKEN, using.keep);
      return tools(payload.dynamic_tools);
    }
    if (type === "compacted") {
      const history = payload.replacement_history ?? [];
      clear(ledger, history.some((item) => item.type === "additional_tools") ? ["system"] : ["system", "tools"]);
      for (const item of history) {
        if (item.type === "additional_tools") tools(item.tools);
        else if (item.type === "message") said(log, item, using);
        else if (item.type === "compaction") add(ledger, SUMMARIES, (item.encrypted_content?.length ?? 0) / PER_TOKEN_ENCRYPTED);
        else if (item.type?.endsWith("_output")) add(ledger, key("tools", "Other"), sizeOfResult(item.output));
      }
      return;
    }
    if (type === "token_usage_record") {
      const { input_tokens = 0, cached_input_tokens = 0, reasoning_output_tokens = 0 } = payload.usage ?? {};
      request(ledger, at, input_tokens, cached_input_tokens);
      add(ledger, THINKING, reasoning_output_tokens);
      add(ledger, REPLIES, log.said);
      log.said = 0;
      return;
    }
    if (type !== "response_item") return;
    if (payload.type === "additional_tools") return tools(payload.tools);
    if (payload.type === "message") return said(log, payload, using);
    if (payload.type?.endsWith("_call") && payload.call_id) {
      const input = payload.input ?? payload.arguments;
      log.calls[payload.call_id] = { name: called(payload.name ?? "unnamed", asObject(input), using.apps), size: tokens(input) };
      return;
    }
    if (!payload.type?.endsWith("_output")) return;
    const call = log.calls[payload.call_id ?? ""] ?? { name: WRITTEN, size: 0 };
    delete log.calls[payload.call_id ?? ""];
    const result = sizeOfResult(payload.output);
    if (log.inside.length > 0) return share(log, call.size, result);
    add(ledger, call.name === NOTHING_RUN ? WRITTEN : call.name, call.size + result);
  },
};

function asObject(input: unknown): unknown {
  if (typeof input !== "string" || !input.startsWith("{")) return input;
  try {
    return JSON.parse(input);
  } catch {
    return input;
  }
}
