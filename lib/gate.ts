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

/** A problem to report before anyone is asked to approve a call that cannot work. */
export function inputProblem(tool: Tool, args: Record<string, unknown>): string | null {
  const { properties = {}, required = [], additionalProperties } = tool.inputSchema ?? {};
  const missing = required.filter((key) => !(key in args));
  if (missing.length > 0) return `Missing input: ${missing.join(", ")}`;
  const unknown = additionalProperties === false ? Object.keys(args).filter((key) => !(key in properties)) : [];
  return unknown.length > 0 ? `Unknown input: ${unknown.join(", ")}` : null;
}

/** JSON with sorted keys, so the same call always gives the same text. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)))
      : entry,
  );
}

/** Up to `limit` tools, best match first. Every word must appear in the tool or its app's name. */
export function search<Entry extends { tool: Tool; appName: string }>(entries: Entry[], words: string[], limit: number) {
  const wanted = words.flatMap((word) => word.toLowerCase().split(/\s+/)).filter(Boolean);
  const scored = entries
    .map((entry) => {
      const name = entry.tool.name.toLowerCase();
      const text = `${entry.appName} ${name} ${entry.tool.description}`.toLowerCase();
      const score = wanted.every((word) => text.includes(word))
        ? 1 + wanted.filter((word) => name.includes(word)).length * 10
        : 0;
      return { entry, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.entry.tool.name.localeCompare(b.entry.tool.name));
  return { matches: scored.slice(0, limit).map(({ entry }) => entry), total: scored.length };
}
