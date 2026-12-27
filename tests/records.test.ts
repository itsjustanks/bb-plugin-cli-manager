import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { experimental_createHostEntryHarness } from "@get-bb/plugin-sdk/testing/host";
import { expect, test, vi } from "vitest";
import type { MachineUse } from "../lib/use/contract";
import { add, createLedger, key, request } from "../lib/use/ledger";
import { called, command, connection, listedTool, setupParts } from "../lib/use/names";
import { createRecords } from "../lib/use/store";

const NOW = Date.now();
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const lines = (records: object[]) => records.map((record) => JSON.stringify(record) + "\n").join("");
const SECRET = "sk-the-password-is-in-this-message";

function world() {
  const home = mkdtempSync(join(tmpdir(), "records-"));
  const folders = { claude: join(home, "claude"), codex: join(home, "codex"), saved: join(home, "saved") };
  const write = (path: string, records: object[]) => {
    mkdirSync(dirname(join(home, path)), { recursive: true });
    writeFileSync(join(home, path), lines(records));
  };
  const open = () => createRecords(folders);
  const read = (records = open(), input: Partial<Parameters<ReturnType<typeof open>["read"]>[0]> = {}) =>
    records.read({ days: 7, sessions: null, ms: 5_000, apps: { searchatlas: "searchatlas" }, ...input }, new AbortController().signal);
  const saved = () =>
    readdirSync(folders.saved, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"))
      .join("\n");
  return { home, folders, write, open, read, saved };
}
const row = (use: MachineUse, group: string, name: string) => use.rows.find((item) => item.group === group && item.name === name);
const parts = (use: MachineUse) => use.rows.reduce((total, { loaded, used }) => total + loaded + used, 0);

// ---- Claude ----------------------------------------------------------------

const answer = (id: string, size: number, content: object[], more: object = {}) => ({
  type: "assistant",
  timestamp: at(5),
  message: { id, content, usage: { input_tokens: 10, cache_read_input_tokens: size - 10, cache_creation_input_tokens: 0, output_tokens: 50 } },
  ...more,
});
const result = (id: string, content: unknown) => ({ type: "user", timestamp: at(4), message: { content: [{ type: "tool_result", tool_use_id: id, content }] } });
const attachment = (kind: object, content = "") => ({ parentUuid: null, attachment: kind, type: "attachment", timestamp: at(9), rendered: [{ content }] });
const claudeChat = [
  attachment({ type: "prompt_snapshot", systemPrompt: ["You are an agent. ".repeat(40), `The following instructions come from the BB plugin "memory":\n${"Remember. ".repeat(60)}`] }),
  attachment({ type: "skill_listing", isInitial: true }, "Skills:\n\n- bb-global-skills:pre-push: Checks before a push.\n- diagrams: Draws them, and has a long story to tell about it."),
  { type: "api-request-shape", timestamp: at(9), shape: { tools: [{ name: "Bash", description: "x".repeat(300) }, { name: "mcp__bb__notion__search", description: "x".repeat(600) }] } },
  { type: "user", timestamp: at(8), message: { content: `Please push. ${SECRET}` } },
  answer("msg_1", 2_000, [{ type: "text", text: "On it." }]),
  answer("msg_1", 2_000, [{ type: "tool_use", id: "t1", name: "Skill", input: { skill: "bb-global-skills:pre-push" } }]),
  result("t1", "Launching"),
  { type: "user", isMeta: true, timestamp: at(4), message: { content: [{ type: "text", text: `Base directory for this skill: /x/skills/pre-push\n${"Do this. ".repeat(300)}` }] } },
  answer("msg_2", 3_000, [{ type: "tool_use", id: "t2", name: "Bash", input: { command: "cd app && git status --short" } }]),
  result("t2", "M a.ts\n".repeat(200)),
  answer("msg_3", 3_600, [{ type: "text", text: "Pushed." }]),
];

test("Claude: every part is named, and together they are exactly what the models read", async () => {
  const { write, read } = world();
  write("claude/project/chat-1.jsonl", claudeChat);
  const { left, use } = await read();
  expect(left).toBe(0);
  expect(use).toMatchObject({ tokens: 8_600, cached: 8_570, steps: 3 }); // msg_1 takes two lines and is one request
  expect(Math.abs(parts(use) - use.tokens)).toBeLessThan(10);
  const skill = row(use, "skills", "pre-push")!;
  expect(skill.uses).toBe(1);
  expect(skill.loaded).toBeGreaterThan(0);
  expect(skill.used).toBeGreaterThan(skill.loaded);
  expect(row(use, "skills", "diagrams")).toMatchObject({ uses: 0, used: 0 });
  expect(row(use, "apps", "notion")!.loaded).toBeGreaterThan(row(use, "tools", "Commands, files and skills")!.loaded);
  expect(row(use, "work", "git status")).toMatchObject({ uses: 1, loaded: 0 });
  expect(row(use, "setup", "BB plugin: memory")!.used).toBeGreaterThan(0);
  expect(row(use, "talk", "Prompts and messages")!.used).toBeGreaterThan(0);
});

test("Claude: a helper counts for the chat that started it, and a summary replaces what came before", async () => {
  const { write, read } = world();
  write("claude/project/chat-1.jsonl", [
    ...claudeChat,
    { type: "system", subtype: "compact_boundary", timestamp: at(3) },
    { type: "user", isCompactSummary: true, timestamp: at(3), message: { content: "So far: ".repeat(60) } },
    answer("msg_4", 1_000, [{ type: "text", text: "Go on." }]),
  ]);
  write("claude/project/chat-1/subagents/agent-7.jsonl", [{ type: "user", timestamp: at(3), message: { content: "Look around." } }, answer("msg_9", 500, [])]);
  const before = world();
  before.write("claude/project/chat-1.jsonl", claudeChat);
  const { use } = await read();
  expect(use.sessions).toHaveLength(1);
  expect(use.sessions[0]).toMatchObject({ id: "chat-1", agent: "Claude", tokens: 10_100, steps: 5 });
  expect(row(use, "talk", "Summaries of older messages")!.used).toBeGreaterThan(0);
  // The skill's text was gone after the summary, so it wasn't read again.
  expect(row(use, "skills", "pre-push")!.used).toBe(row((await before.read()).use, "skills", "pre-push")!.used);
});

// ---- Codex -----------------------------------------------------------------

const codexMeta = (id: string, more: object = {}) => ({ timestamp: at(9), type: "session_meta", payload: { session_id: id, id, base_instructions: { text: "You are Codex. ".repeat(100) }, dynamic_tools: [], ...more } });
const item = (payload: object) => ({ timestamp: at(6), type: "response_item", payload });
const event = (done: object) => ({ timestamp: at(6), type: "event_msg", payload: { type: "item_completed", item: done } });
const usage = (input_tokens: number, minutesAgo = 5) => ({ timestamp: at(minutesAgo), type: "token_usage_record", payload: { usage: { input_tokens, cached_input_tokens: 100, output_tokens: 20, reasoning_output_tokens: 10 } } });
const script = (id: string, input: string) => item({ type: "custom_tool_call", name: "exec", call_id: id, input });
const output = (id: string, text: string) => item({ type: "custom_tool_call_output", call_id: id, output: [{ type: "input_text", text }] });
const codexChat = [
  codexMeta("cx-1"),
  item({ type: "additional_tools", tools: [{ name: "exec", description: `Runs a script.\n### \`exec_command\`\n${"a".repeat(200)}\n### \`mcp__acme_work__SEARCH\`\n${"b".repeat(400)}\n### \`image_gen__imagegen\`\n${"c".repeat(100)}` }] }),
  item({ type: "message", role: "developer", content: [{ type: "input_text", text: "<skills_instructions>\n## Skills\n- pre-push: Checks. (file: /skills/pre-push/SKILL.md)\n- maps: Draws maps. (file: /skills/maps/SKILL.md)\n" }] }),
  item({ type: "message", role: "user", content: [{ type: "input_text", text: "# AGENTS.md instructions for /app\nBe kind." }, { type: "input_text", text: `Fix it. ${SECRET}` }] }),
  script("c1", "await tools.exec_command({cmd:'cat a'}); await tools.mcp__acme_work__SEARCH({})"),
  usage(2_000),
  event({ type: "CommandExecution", command: ["bash", "-lc", "cat /skills/pre-push/SKILL.md"], aggregated_output: "z".repeat(3_000) }),
  event({ type: "McpToolCall", server: "acme_work", tool: "SEARCH", arguments: { q: "x" }, result: { content: [{ type: "text", text: "y".repeat(1_000) }] } }),
  output("c1", "z".repeat(4_000)),
  script("c2", "await tools.exec_command({cmd:'bb cli-manager code'})"),
  usage(3_000),
  event({ type: "CommandExecution", command: ["bash", "-lc", "bb cli-manager code 'return await searchatlas.sites({})'"], aggregated_output: "{}" }),
  output("c2", "{}"),
  item({ type: "message", role: "assistant", content: [{ type: "output_text", text: "Done." }] }),
  usage(3_100),
];

test("Codex: a script's result is shared by what the script really did", async () => {
  const { write, read } = world();
  write("codex/2026/12/25/rollout-cx-1.jsonl", codexChat);
  const { use } = await read();
  expect(use).toMatchObject({ tokens: 8_100, cached: 300, steps: 3 });
  expect(Math.abs(parts(use) - use.tokens)).toBeLessThan(10);
  const skill = row(use, "skills", "pre-push")!;
  const app = row(use, "apps", "acme_work")!;
  expect(skill.uses).toBe(1);
  expect(app.uses).toBe(1);
  expect(skill.used / app.used).toBeGreaterThan(2); // three times the output
  expect(app.loaded).toBeGreaterThan(0);
  expect(row(use, "apps", "cli:searchatlas")).toMatchObject({ uses: 1, loaded: 0 });
  expect(row(use, "skills", "maps")).toMatchObject({ uses: 0, used: 0 });
  expect(row(use, "tools", "Image generation")).toMatchObject({ uses: 0 });
  expect(row(use, "setup", "AGENTS.md")!.used).toBeGreaterThan(0);
});

test("Codex: its own check of commands counts for the chat, under its own name", async () => {
  const { write, read } = world();
  write("codex/2026/12/25/rollout-cx-1.jsonl", codexChat);
  write("codex/2026/12/25/rollout-cx-2.jsonl", [codexMeta("cx-2", { session_id: "cx-1", thread_source: "guardian_review" }), usage(700)]);
  const { use } = await read();
  expect(use.sessions).toEqual([expect.objectContaining({ id: "cx-1", agent: "Codex", tokens: 8_800, steps: 4 })]);
  expect(row(use, "tools", "Codex's check of risky commands")).toMatchObject({ uses: 1, used: 700 });
});

test("Codex: after a summary, only what it kept is still there", async () => {
  const { write, read } = world();
  write("codex/2026/12/25/rollout-cx-1.jsonl", [
    ...codexChat,
    { timestamp: at(3), type: "compacted", payload: { replacement_history: [{ type: "message", role: "user", content: [{ text: "Fix it." }] }, { type: "compaction", encrypted_content: "e".repeat(9_000) }] } },
    usage(900, 2),
  ]);
  const { use } = await read();
  const first = world();
  first.write("codex/2026/12/25/rollout-cx-1.jsonl", codexChat);
  expect(use.tokens).toBe(9_000);
  expect(row(use, "skills", "pre-push")!.used).toBe(row((await first.read()).use, "skills", "pre-push")!.used);
  expect(row(use, "talk", "Summaries of older messages")!.used).toBeGreaterThan(0);
});

// ---- reading on ------------------------------------------------------------

test("reading on after a restart gives the same figures as reading once", async () => {
  const once = world();
  once.write("codex/2026/12/25/rollout-cx-1.jsonl", codexChat);
  const steps = world();
  const file = join(steps.home, "codex/2026/12/25/rollout-cx-1.jsonl");
  steps.write("codex/2026/12/25/rollout-cx-1.jsonl", []);
  const text = lines(codexChat);
  for (let from = 0; from < text.length; from += 1_111) {
    appendFileSync(file, text.slice(from, from + 1_111)); // ends in the middle of a record
    await steps.read(steps.open());
  }
  const { left, use } = await steps.read(steps.open());
  expect(left).toBe(0);
  const whole = (await once.read()).use;
  expect(use).toMatchObject({ tokens: whole.tokens, steps: whole.steps, cached: whole.cached });
  for (const { group, name, uses, loaded, used } of whole.rows) {
    const same = row(use, group, name)!;
    expect(same.uses).toBe(uses);
    expect(Math.abs(same.loaded + same.used - loaded - used)).toBeLessThan(5);
  }
});

test("a call that has no time left says how much is still to read", async () => {
  const { write, open, read } = world();
  write("claude/project/chat-1.jsonl", claudeChat);
  const records = open();
  const first = await read(records, { ms: 0 });
  expect(first.left).toBe(first.size);
  expect(first.use).toMatchObject({ tokens: 0, rows: [], sessions: [] });
  expect((await read(records)).left).toBe(0);
});

test("two readers at once don't count a chat twice, and a replaced file is read again", async () => {
  const { write, open, read } = world();
  write("claude/project/chat-1.jsonl", claudeChat);
  const records = open();
  const [one, two] = await Promise.all([read(records), read(records, { sessions: ["chat-1"] })]);
  expect(one.use.tokens).toBe(8_600);
  expect(two.use.tokens).toBe(8_600);
  write("claude/project/chat-1.jsonl", [answer("msg_x", 400, [])]);
  expect((await read(records)).use.tokens).toBe(400);
  write("claude/project/chat-1.jsonl", [answer("msg_y", 500, []), answer("msg_z", 600, [])]); // longer than before
  expect((await read(records)).use.tokens).toBe(1_100);
});

test("one chat, and days gone by, are left out when not asked for", async () => {
  const { write, open, read } = world();
  const old = { ...answer("msg_old", 5_000, []), timestamp: at(10 * 24 * 60) };
  write("claude/project/chat-1.jsonl", [old, answer("msg_new", 400, [])]);
  write("claude/project/chat-2.jsonl", [answer("msg_other", 300, [])]);
  const records = open();
  expect((await read(records, { sessions: ["chat-1"] })).use.tokens).toBe(400);
  expect((await read(records)).use.tokens).toBe(700);
  expect((await read(records, { days: 30 })).use.tokens).toBe(5_700);
});

test("broken lines and unknown records are passed over", async () => {
  const { write, home, read } = world();
  write("claude/project/chat-1.jsonl", [{ type: "assistant" }, { type: "user", message: {} }, { attachment: {} }, answer("msg_1", 400, [{ type: "new_kind" }])]);
  appendFileSync(join(home, "claude/project/chat-1.jsonl"), '{"type":"assistant","mess\nnull\n[]\n');
  write("codex/rollout-cx-1.jsonl", [codexMeta("cx-1"), { type: "event_msg", payload: { type: "item_completed", item: { type: "CommandExecution" } } }, item({ type: "custom_tool_call_output" }), { type: "compacted", payload: {} }, usage(600)]);
  appendFileSync(join(home, "claude/project/chat-1.jsonl"), lines([{ type: "attachment", attachment: { type: "instructions", files: 7 } }, answer("msg_2", 500, [])]));
  expect((await read()).use.tokens).toBe(1_500);
});

test("no message leaves the machine, or is saved", async () => {
  const { write, read, saved } = world();
  write("claude/project/chat-1.jsonl", claudeChat);
  write("codex/rollout-cx-1.jsonl", codexChat);
  const answer = JSON.stringify(await read());
  for (const text of [answer, saved()]) {
    expect(text).toContain("pre-push");
    expect(text).not.toContain(SECRET);
    expect(text).not.toMatch(/Please push|Remember\.|zzz/);
  }
});

test("figures of an older version, and of records long untouched, are tidied up", async () => {
  const { write, read, folders } = world();
  write("claude/project/chat-1.jsonl", claudeChat);
  mkdirSync(join(folders.saved, "token-use-0"), { recursive: true });
  mkdirSync(join(folders.saved, "token-use-1/files"), { recursive: true });
  const [old, recent] = ["old.json", "recent.json"].map((name) => join(folders.saved, "token-use-1/files", name));
  for (const path of [old!, recent!]) writeFileSync(path, "{}");
  utimesSync(old!, 1, 1);
  await read();
  expect(existsSync(join(folders.saved, "token-use-0"))).toBe(false);
  expect([old, recent].map((path) => existsSync(path!))).toEqual([false, true]);
});

test("the machine's own part answers with what is in the agents' folders", async () => {
  const { write, home } = world();
  write("projects/project/chat-1.jsonl", claudeChat);
  vi.stubEnv("CLAUDE_CONFIG_DIR", home);
  vi.stubEnv("CODEX_HOME", join(home, "nothing-here"));
  const { default: entry } = await import("../host/entry");
  const machine = experimental_createHostEntryHarness(entry, { experimental_paths: { dataDir: join(home, "saved"), tempDir: home } });
  const found = await machine.experimental_call("read", { days: 7, sessions: null, ms: 5_000, apps: {} });
  expect(found).toMatchObject({ left: 0, use: { tokens: 8_600, sessions: [{ id: "chat-1" }] } });
  await machine.experimental_dispose();
  vi.unstubAllEnvs();
});

// ---- sizes and names -------------------------------------------------------

test("a guess that is far off doesn't make the parts add up to more or less than was read", () => {
  const ledger = createLedger();
  const live = () => Object.values(ledger.live).reduce((total, size) => total + size, 0);
  const text = key("talk", "Replies");
  for (const [guess, size] of [[100, 1_000], [5_000, 1_200], [10, 300], [0, 301]] as const) {
    add(ledger, text, guess);
    request(ledger, NOW, size, 0);
    expect(live()).toBeCloseTo(size, 5);
  }
  expect(Object.values(ledger.days)[0]).toMatchObject({ tokens: 2_801, steps: 4 });
});

test.each([
  ["cd /app && rg -n foo src | head", "work\trg"],
  ["export A=1; if [ -f x ]; then cat x; fi", "work\tcat"],
  ["FOO=1 timeout 20s node build.mjs", "work\tnode"],
  ["git -C x status", "work\tgit"],
  ["/usr/bin/gh pr view 1", "work\tgh pr"],
  ["cat ~/.claude/skills/pre-push/SKILL.md", "skills\tpre-push"],
  ["bb cli-manager run searchatlas sites", "apps\tcli:searchatlas"],
  ["bb cli-manager list", "work\tbb cli-manager"],
  ["printf 'first\nhunter2 is the password\n' > x", "work\tShell setup"],
  ["echo \"a\nhunter2 b\"; ls", "work\tls"],
  ["true <<'EOF'\nhunter2 c\nEOF\nwc -l x", "work\twc"],
  ["read x <<< word; jq . a.json", "work\tjq"],
  ["cd /app", "work\tShell setup"],
  ["", "work\tShell setup"],
])("the command %s is %s", (text, name) => {
  expect(command(text, { searchatlas: "searchatlas" })).toBe(name);
});

test("tools of a connection count for the connection, and BB's own for BB", () => {
  expect(connection("mcp__bb__acme_work__SEARCH_TOOLS")).toBe("apps\tacme_work");
  expect(connection("mcp__claude_ai_Slack__send")).toBe("apps\tclaude_ai_Slack");
  expect(connection("mcp__bb-bridge__ballast_status")).toBe("tools\tballast_status");
  expect(connection("Bash")).toBeNull();
  expect(listedTool("web__run")).toBe(listedTool("WebSearch"));
});

test("a script counts for the app it uses, also through the tool", () => {
  const apps = { paid_media: "paid-media" };
  for (const name of ["cli_manager_code", "mcp__bb-bridge__cli_manager_code"]) {
    expect(called(name, { script: "return await paid_media.get_balance()" }, apps)).toBe("apps\tcli:paid-media");
    expect(called(name, { script: "return data.length" }, apps)).toBe("tools\tcli_manager_code");
  }
});

test("a setup text without plugins is one part", () => {
  expect(setupParts("You are an agent.")).toEqual([["setup\tSystem prompt", 17]]);
  expect(setupParts("")).toEqual([]);
  expect(setupParts('A\nThe following dynamic instructions come from the BB plugin "x" for its tool "y":\nB\nThe following user instructions come from <dataDir>/AGENTS.md:\nC').map(([name]) => name)).toEqual([
    "setup\tSystem prompt",
    "setup\tBB plugin: x",
    "setup\tAGENTS.md",
  ]);
});
