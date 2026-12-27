import { onlyLooksUp } from "./lookup";
import { inputOf } from "./signature";

export interface Tool {
  name: string;
  description: string;
  inputSchema?: { properties?: Record<string, unknown>; required?: string[]; additionalProperties?: unknown };
  hints?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

/** Search Atlas puts this in a tool's description when it wants a person asked. */
export const WANTS_ASKING = /\[REQUIRES CONFIRMATION\]/i;

/** The app itself says this tool changes something, so it asks even if somebody reviewed it. */
export const isMarked = ({ description, hints }: Tool): boolean =>
  WANTS_ASKING.test(description) || hints?.readOnlyHint === false || hints?.destructiveHint === true;

/** Nothing says that it only looks something up: not the app, the user, or its own name and description. */
export const mayChange = (tool: Tool, lookups: ReadonlySet<string>): boolean =>
  isMarked(tool) || !(tool.hints?.readOnlyHint === true || lookups.has(tool.name) || onlyLooksUp(tool.name, tool.description));

export const UNCLEAR = "Changes something, or its cost isn't clear";
/** Whether what an app says about a tool talks of spending. A purchase order or credit note is only a document. */
export const mentionsSpending = (description: string): boolean =>
  /\b(credits?|HDC|charge[sd]?|purchase|quota|billed)\b/i.test(description.replace(/\b(purchase orders?|credit (notes?|memos?|cards?)|debits and credits)\b/gi, ""));

/** The app says it only looks something up, and nothing suggests it spends credits, contacts people or touches ads. */
export const isOwnLookup = (tool: Tool): boolean =>
  tool.hints?.readOnlyHint === true && !isMarked(tool) && reasonToAsk(tool, new Set()) === UNCLEAR;

/** Null when the tool may run at once; otherwise why the user must be asked. */
export function reasonToAsk(tool: Tool, lookups: ReadonlySet<string>): string | null {
  if (lookups.has(tool.name) && !isMarked(tool)) return null;

  const { name, description } = tool;
  if (/^(ppc|ad_studio|ads)_/.test(name)) return "May change ads or ad settings";
  if (/^dpr_|(^|_)(send|reply|sms|email|outreach|invite)(_|$)/.test(name)) return "May contact people";
  if (mentionsSpending(description)) return "May spend credits";
  return UNCLEAR;
}

/** What an app says it uses when an input is left out, or undefined. */
function defaultOf(field: unknown): unknown {
  if (!field || typeof field !== "object") return undefined;
  const { default: value, type, description } = field as { default?: unknown; type?: unknown; description?: unknown };
  if (value !== undefined && value !== null) return value;
  // Some apps only write it down: "Default false."
  const said = type === "boolean" && typeof description === "string" ? /\bdefaults?(?: to| is|:)? (true|false)\b/i.exec(description)?.[1] : undefined;
  return said ? said.toLowerCase() === "true" : undefined;
}

/** Every default the app states, for judging what a call really does. */
export const statedDefaults = ({ inputSchema }: Tool): Record<string, unknown> =>
  Object.fromEntries(Object.entries(inputSchema?.properties ?? {}).flatMap(([key, field]) => (defaultOf(field) === undefined ? [] : [[key, defaultOf(field)]])));

/** The input with every required field that was left out and has a default. The card shows these too. */
export function withDefaults({ inputSchema }: Tool, args: Record<string, unknown>): Record<string, unknown> {
  const { properties = {}, required = [] } = inputSchema ?? {};
  const added = required.flatMap((key) => {
    const value = key in args ? undefined : defaultOf(properties[key]);
    return value === undefined ? [] : [[key, value] as const];
  });
  return added.length > 0 ? { ...args, ...Object.fromEntries(added) } : args;
}

/** A problem to report before anyone is asked to approve a call that cannot work. */
export function inputProblem(tool: Tool, args: Record<string, unknown>): string | null {
  const { properties = {}, required = [], additionalProperties } = tool.inputSchema ?? {};
  const missing = required.filter((key) => !(key in args));
  if (missing.length > 0) return `Missing input: ${missing.join(", ")}. It takes ${inputOf(tool)}`;
  const unknown = additionalProperties === false ? Object.keys(args).filter((key) => !(key in properties)) : [];
  return unknown.length > 0 ? `Unknown input: ${unknown.join(", ")}. It takes ${inputOf(tool)}` : null;
}

/** JSON with sorted keys, so the same call always gives the same text. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)))
      : entry,
  );
}
