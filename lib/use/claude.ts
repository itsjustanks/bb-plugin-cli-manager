// Reads Claude Code's records: one line for each message, attachment and request.
import { add, clear, countUse, key, place, request, type Key } from "./ledger";
import { IMAGE, lengthOf, type Log, type Reader } from "./log";
import { called, fileName, FROM_BB, listed, listedTool, PROMPTS, REMINDERS, REPLIES, setupParts, skill, SUMMARIES, THINKING, WRITTEN } from "./names";

/** Claude's own tokens are short. */
const PER_TOKEN = 2.75;
const PLACES = ["system", "tools"];

interface Block {
  type: string;
  id?: string;
  name?: string;
  input?: unknown;
  text?: string;
  tool_use_id?: string;
  content?: unknown;
}
interface Usage {
  input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  output_tokens?: number;
}
interface Attachment {
  type?: string;
  systemPrompt?: string[];
  content?: unknown;
  isInitial?: boolean;
  files?: Array<{ path: string; content: string }>;
  addedLines?: string[];
  addedNames?: string[];
  addedBlocks?: string[];
  skills?: Array<{ name: string; content: string }>;
}
interface Line {
  type?: string;
  subtype?: string;
  timestamp?: string;
  message?: { id?: string; content?: string | Block[]; usage?: Usage };
  isMeta?: boolean;
  isCompactSummary?: boolean;
  attachment?: Attachment;
  rendered?: Array<{ content?: unknown }>;
  shapeHash?: string;
  shape?: { tools?: Array<{ name?: string }> };
}

const OTHER = /^\{"type":"(?!assistant|user|system|attachment|api-request-shape)/;
const tokens = (value: unknown) => lengthOf(value) / PER_TOKEN;
/** What a connection told the agent about itself. BB's own two are BB's instructions. */
const connector = (name: string): Key => (/^bb(-bridge)?$/.test(name) ? FROM_BB : key("apps", name));

/** Thinking isn't written down, so it is what an answer took beyond its text. */
function closeAnswer(log: Log): void {
  const { answer } = log;
  if (answer) add(log.ledger, THINKING, answer.tokens - answer.seen);
  log.answer = null;
}

function attached(log: Log, { attachment = {}, rendered = [] }: Line, keep: Parameters<Reader["read"]>[2]["keep"]): void {
  const { ledger } = log;
  const text = rendered.map(({ content }) => (typeof content === "string" ? content : "")).join("");
  const list = (where: string, entries: Parameters<typeof place>[2]) => place(ledger, where, entries, PER_TOKEN, keep);
  switch (attachment.type) {
    case "prompt_snapshot":
      return list("system", setupParts((attachment.systemPrompt ?? []).join("\n")));
    case "skill_listing": {
      const entries = listed(text || String(attachment.content ?? ""), skill);
      return list(attachment.isInitial === false ? `skills:${entries[0]?.[0]}` : "skills", entries);
    }
    case "instructions":
      for (const { path, content } of attachment.files ?? []) add(ledger, key("setup", fileName(path)), tokens(content));
      return;
    case "deferred_tools_delta": {
      const lines = attachment.addedLines ?? [];
      return list(`parked:${lines[0]}:${lines.length}`, lines.map((line) => [listedTool(line.split(/[\s:]/)[0] ?? line), line.length + 1]));
    }
    case "mcp_instructions_delta": {
      const names = attachment.addedNames ?? [];
      return list(`connections:${names.join()}`, names.map((name, index) => [connector(name), attachment.addedBlocks?.[index]?.length ?? 0]));
    }
    case "invoked_skills":
      for (const { name, content } of attachment.skills ?? []) add(ledger, skill(name), tokens(content));
      return;
    default:
      add(ledger, REMINDERS, tokens(text));
  }
}

function sizeOfResult(content: unknown): number {
  if (!Array.isArray(content)) return tokens(content);
  return (content as Block[]).reduce((total, block) => total + (block.type === "image" ? IMAGE : tokens(block.text ?? block)), 0);
}

export const claude: Reader = {
  matters: (start) => !OTHER.test(start),
  read(log, record, { apps, keep }) {
    const line = record as Line;
    const { ledger } = log;
    const at = Date.parse(line.timestamp ?? "") || ledger.lastAt;
    if (line.type === "system") {
      if (line.subtype === "compact_boundary") {
        log.answer = null;
        clear(ledger, PLACES);
      }
      return;
    }
    if (line.type === "api-request-shape") {
      const tools = (line.shape?.tools ?? []).map((tool): [Key, number] => [listedTool(tool.name ?? "unnamed"), lengthOf(tool)]);
      return place(ledger, "tools", tools, PER_TOKEN, keep);
    }
    if (line.type === "attachment" || line.attachment) return attached(log, line, keep);
    const { message } = line;
    if (!message) return;
    const blocks: Block[] = typeof message.content === "string" ? [{ type: "text", text: message.content }] : (message.content ?? []);

    if (line.type === "assistant") {
      const { usage, id = "" } = message;
      // One answer takes several lines, each with the same id. Its output size is only final on the last.
      if (usage && log.answer?.id !== id) {
        closeAnswer(log);
        const read = usage.cache_read_input_tokens ?? 0;
        request(ledger, at, (usage.input_tokens ?? 0) + read + (usage.cache_creation_input_tokens ?? 0), read);
        log.answer = { id, tokens: 0, seen: 0 };
      }
      const written = (name: Key, size: number) => {
        add(ledger, name, size);
        if (log.answer) log.answer.seen += size;
      };
      for (const block of blocks) {
        if (block.type === "text") written(REPLIES, tokens(block.text));
        if (block.type !== "tool_use" || !block.id) continue;
        const name = called(block.name ?? "unnamed", block.input, apps);
        log.calls[block.id] = { name, size: 0 };
        countUse(ledger, name, at);
        written(name.startsWith("tools\t") ? WRITTEN : name, tokens(block.input));
      }
      if (log.answer && usage) log.answer.tokens = usage.output_tokens ?? 0;
      return;
    }
    if (line.type !== "user") return;
    for (const block of blocks) {
      if (block.type === "tool_result") {
        const name = log.calls[block.tool_use_id ?? ""]?.name ?? key("tools", "Other");
        delete log.calls[block.tool_use_id ?? ""];
        add(ledger, name, sizeOfResult(block.content));
      } else if (block.type === "image") {
        add(ledger, PROMPTS, IMAGE);
      } else if (block.type === "text") {
        const opened = /^Base directory for this skill: \S*\/skills\/([\w.-]+)/.exec(block.text ?? "")?.[1];
        const name = opened ? skill(opened) : line.isCompactSummary ? SUMMARIES : line.isMeta ? REMINDERS : PROMPTS;
        add(ledger, name, tokens(block.text));
      }
    }
  },
};
