// A made-up week of token use, in the proportions of a real one.
import type { TokenUse, UseItem, UseSummary } from "../lib/contract";

const M = 1_000_000;
const item = (name: string, used: number, uses = 0, loaded = 0): UseItem => ({ name, uses, loaded: loaded * M, used: used * M });
const sum = (items: UseItem[], more = 0) => items.reduce((total, { loaded, used }) => total + loaded + used, 0) + more * M;

const talk = [item("Prompts and messages", 1_206), item("Summaries of older messages", 921), item("Scripts and requests it wrote", 628), item("Thinking", 174), item("Replies", 36), item("Reminders", 16)];
const setup = [item("AGENTS.md", 940), item("System prompt", 251), item("CLAUDE.md", 134), item("Connector instructions", 7)];
const work = [item("sed", 407, 12_966), item("cat", 404, 22_341), item("rg", 195, 9_559), item("head", 108, 4_030), item("tail", 97, 5_544), item("python3", 93, 11_294), item("ls", 89, 4_273), item("git status", 37, 935)];
const skills = [item("release-checks", 15.3, 295, 1.1), item("pre-push", 11.7, 277, 0.9), item("browser-automation", 7.9, 298, 1.4), item("image-search", 0, 0, 2.6), item("spreadsheet-tools", 0, 0, 2.1), item("deploy-latest", 2.2, 75, 0.8)];
const apps = [item("Composio · Work", 12.2, 1_461, 9.8), item("Notion", 11.4, 2_375, 21), item("CLI Manager · Search Atlas", 4.2, 1_058), item("Linear", 0, 0, 38), item("Stripe", 0.4, 12, 6.2)];
const tools = [item("exec", 0, 0, 284), item("ballast_status", 41, 7_519, 1), item("ImageView", 76, 5_336), item("Artifact", 0, 0, 27), item("WebSearch", 9, 420, 2)];

export const total: UseSummary = {
  tokens: sum(talk) + sum(setup) + sum(work, 760) + sum(skills, 210) + sum(apps) + sum(tools, 90) + 96 * M,
  cached: 7_300 * M,
  steps: 52_546,
  groups: [
    { id: "talk", tokens: sum(talk), items: talk, more: null, idle: null },
    { id: "work", tokens: sum(work, 760), items: work, more: { count: 212, tokens: 760 * M }, idle: null },
    { id: "setup", tokens: sum(setup), items: setup, more: null, idle: null },
    { id: "tools", tokens: sum(tools, 90), items: tools, more: { count: 64, tokens: 90 * M }, idle: { count: 41, tokens: 61 * M } },
    { id: "skills", tokens: sum(skills, 210), items: skills, more: { count: 244, tokens: 210 * M }, idle: { count: 213, tokens: 188 * M } },
    { id: "apps", tokens: sum(apps), items: apps, more: null, idle: { count: 1, tokens: 38 * M } },
    { id: "unknown", tokens: 96 * M, items: [], more: null, idle: null },
  ],
};

const shares = (tokens: number, ...parts: Array<[UseSummary["groups"][number]["id"], number]>) => parts.map(([id, part]) => ({ id, tokens: Math.round(tokens * part) }));
export const tokenUse: TokenUse = {
  days: 7,
  reading: { done: true, part: 1 },
  total,
  chats: [
    { threadId: "thr_1", title: "Fix the checkout form on small screens", agents: ["Codex"], tokens: 1_340 * M, steps: 8_120, lastAt: Date.UTC(2026, 11, 25, 9), groups: shares(1_340 * M, ["talk", 0.44], ["work", 0.31], ["setup", 0.2], ["tools", 0.03], ["skills", 0.02]) },
    { threadId: "thr_2", title: "Weekly report", agents: ["Claude"], tokens: 412 * M, steps: 1_204, lastAt: Date.UTC(2026, 11, 24, 22), groups: shares(412 * M, ["setup", 0.5], ["apps", 0.3], ["talk", 0.2]) },
    { threadId: "thr_3", title: "A chat with a title long enough that it has to be cut off somewhere before it reaches the numbers on the right", agents: ["Claude", "Codex"], tokens: 96 * M, steps: 410, lastAt: Date.UTC(2026, 11, 22, 4), groups: shares(96 * M, ["work", 0.7], ["talk", 0.3]) },
    { threadId: null, title: "Outside BB", agents: ["Codex"], tokens: 31 * M, steps: 288, lastAt: Date.UTC(2026, 11, 21, 4), groups: shares(31 * M, ["talk", 0.6], ["work", 0.4]) },
  ],
  moreChats: { count: 208, tokens: 5_100 * M },
  problems: [{ machine: "Old laptop", text: "It isn’t connected." }],
};
