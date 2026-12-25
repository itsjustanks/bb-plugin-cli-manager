import type { App } from "./app-store";
import type { CallOutcome } from "./connection";
import { inputProblem, isMarked, mentionsSpending, reasonToAsk, stableJson, UNCLEAR, WANTS_ASKING, type Tool } from "./gate";
import { hasChange, isLookupName, onlyLooksUp } from "./lookup";
import { plainName } from "./text";

/**
 * Some apps run many different actions through one tool: Composio's
 * `MULTI_EXECUTE_TOOL`, Zapier's `execute_zapier_write_action`, or a `manage_rows`
 * whose `action` is "list" or "delete". Such a tool is judged by the action
 * inside each call, never as a whole.
 */
type Kind =
  /** Runs a list of named actions, and another tool of the app describes each of them. */
  | "batch"
  /** Composio's own list of connected accounts: each entry says what to do with one. */
  | "accounts"
  /** Zapier keeps lookups and changes in two tools. */
  | "sorted"
  /** One of its inputs picks between looking something up and changing it. */
  | "choice"
  /** Runs any action by name, and nothing says what that action does. */
  | "named";

type Input = Record<string, unknown>;
interface Schema {
  type?: unknown;
  enum?: unknown;
  default?: unknown;
  items?: Schema;
  properties?: Record<string, Schema>;
}

const BATCH = /(^|_)MULTI_EXECUTE_TOOL$/;
const ACCOUNTS = /(^|_)MANAGE_CONNECTIONS$/;
const SORTED = /(^|_)execute_zapier_(read|write)_action$/i;
/** These run code or call any address, so an action inside them can't be told. */
const ANYTHING = /(^|_)(REMOTE_WORKBENCH|REMOTE_BASH_TOOL|PROXY_EXECUTE|MULTI_EXECUTE_TOOL)$/i;
const SWITCHES = ["action", "operation"];
/** An input like this can turn a tool that sounds like a lookup into something else. */
const MODES = [...SWITCHES, "method", "mode"];
const RUNS = /(^|[_-])(exec|execute|call|invoke|run)([_-]|$)/i;
const NAMES = ["tool_slug", "tool_name", "toolName", "tool", "action_name", "actionName", "action", "name"];
const INPUTS = ["arguments", "args", "params", "parameters", "input", "tool_args", "tool_input"];
/** Apps that charge for the lookup itself, which their descriptions rarely say. */
const PAID =
  /^(custom)?(ahrefs|apify|apollo|brightdata|browserbase|clearbit|dataforseo|exa(?!m)|firecrawl|hunter|lusha|moz(?!i)|peopledatalabs|perplexity|prospeo|rocketreach|scrapingbee|searchapi|searchatlas|semrush|serpapi|similarweb|snovio|tavily|zoominfo)/;
const SECRET = /(^|_)(secrets?|passwords?|tokens?|credentials?|api_keys?)(_|$)/i;
const CONTACT = /(^|_)(send|reply|forward|sms|email|outreach|invite|message|dm|call|dial|post|publish|tweet|comment)(_|$)/i;
const ADS = /(^|_)(google|meta|facebook|tiktok|linkedin|reddit)?ads(_|$)|(^|_)(ad|ppc|adset|campaign|budget)(_|$)/i;
/** A lookup that does more than look, such as one that renews a link or wakes a server. */
const ALSO_ACTS =
  /\balso (marks?|creates?|sends?|updates?|deletes?|starts?|mutates?)\b|\binvalidates?\b|\bwill be (created|started|resumed|sent|deleted|removed|charged)\b|\b(creates?|generates?|sends?|starts?) (a|an) new\b/i;
const SECRET_IN_TEXT =
  /\b(passwords?|passphrases?|credentials?|secrets?|api[ -]?keys?|(access|auth(entication|orization)?|bearer|refresh|session|bot|api|installation) tokens?|private keys?|signing keys?|connection strings?)\b/i;
/** A sentence about what the call itself needs, or about what it leaves out. */
const ONLY_NEEDS =
  /\b(needs?|needed|requires?|required|requiring|must|scopes?|permissions?|without|excluded?|excluding|redacted|never|not|cannot|encrypt\w*|public|works with|fine-grained|identified by|authenticated by|using|validates?|(key|token|credentials?) (is|are) (used|valid|associated))\b/i;

const NOT_YET = "You haven't let lookups inside this app run freely";
const UNREADABLE = "CLI Manager can't tell what this would run";
const YOUR_CHOICE = "You chose to be asked about this one";
const APP_ASKS = "The app wants you to be asked";

/** A link that anyone who has it can open. */
const OPEN_LINK = /(links?|urls?)\b[^.]*\bwithout (authenticat|(a )?log[ -]?in|logging in|signing in)/i;
/** Whether what an app says about an action means that the answer can hold a password, key or open link. */
const showsSecret = (description: string) =>
  OPEN_LINK.test(description) ||
  description
    .replace(/\bwhen you need to\b/gi, "to")
    .split(/(?<=[.!?:;])\s+|\n+/)
    .some((sentence) => SECRET_IN_TEXT.test(sentence) && !ONLY_NEEDS.test(sentence));
/** The names of the inputs that are switched on, at any depth. */
const switchedOn = (value: unknown): string[] =>
  value && typeof value === "object" ? Object.entries(value).flatMap(([key, entry]) => (entry === true ? [key] : switchedOn(entry))) : [];

const isObject = (value: unknown): value is Input => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const schemaOf = (tool: Tool) => (tool.inputSchema ?? {}) as Schema;
/** An input the app doesn't list may change what runs, so it counts as unreadable. */
const isDeclared = (value: Input, schema: Schema | undefined) => Object.keys(value).every((key) => Object.hasOwn(schema?.properties ?? {}, key));
const optionsOf = (schema: Schema | undefined) =>
  Array.isArray(schema?.enum) ? schema.enum.filter((option): option is string => typeof option === "string") : [];
const isMixed = (options: string[]) => options.some(isLookupName) && !options.every(isLookupName);
const switchesOf = (tool: Tool) => SWITCHES.filter((key) => isMixed(optionsOf(schemaOf(tool).properties?.[key])));

function kindOf(tool: Tool): Kind | null {
  if (BATCH.test(tool.name)) return "batch";
  if (ACCOUNTS.test(tool.name)) return "accounts";
  if (SORTED.test(tool.name)) return "sorted";
  if (tool.hints?.readOnlyHint === true) return null;
  if (switchesOf(tool).length > 0) return "choice";
  const properties = schemaOf(tool).properties ?? {};
  const isNamed = RUNS.test(tool.name) && nameKey(tool) !== undefined && INPUTS.some((key) => key in properties);
  return isNamed ? "named" : null;
}
const nameKey = (tool: Tool) => NAMES.find((key) => tool.inputSchema?.required?.includes(key) && optionsOf(schemaOf(tool).properties?.[key]).length === 0);

/** Whether the app itself says that one action inside a tool only looks something up. */
function isLookupInside(tool: Tool, inner: string): boolean {
  switch (kindOf(tool)) {
    case "accounts":
      return inner === "list";
    case "sorted": {
      const action = inner.split(":").slice(1); // after the app's name
      return /read_action$/i.test(tool.name) && action.length > 0 && !action.some((part) => hasChange(part) || /(^|_)(raw|code|api_request)(_|$)/i.test(part));
    }
    case "choice":
      return inner.split("+").every(isLookupName);
    default:
      return false;
  }
}

/** Whether the user can let agents use a tool, or the lookups inside it, without asking. */
export function canBeFree(tool: Tool): boolean {
  const kind = kindOf(tool);
  if (kind === null) return !isMarked(tool);
  const hasLookups = kind === "sorted" ? /read_action$/i.test(tool.name) : kind !== "named";
  return hasLookups && !WANTS_ASKING.test(tool.description);
}
export const isWrapper = (tool: Tool): boolean => kindOf(tool) !== null;

/** Whether a rule for a name that isn't one of the app's tools can be about an action inside one of them. */
export function isInside(tools: Tool[], name: string): boolean {
  const [outer] = name.split(":");
  if (tools.some((tool) => tool.name === name)) return false;
  return tools.some((tool) => (tool.name === outer ? isWrapper(tool) : kindOf(tool) === "batch"));
}

/** The user's rules for actions that run inside a tool. Setting the tool itself to ask again ends them. */
export function rulesInside(tools: Tool[], name: string, rules: string[]): string[] {
  const tool = tools.find((entry) => entry.name === name);
  if (!tool || !isWrapper(tool)) return rules.filter((rule) => rule.startsWith(`${name}:`));
  return rules.filter((rule) => rule.startsWith(`${name}:`) || (kindOf(tool) === "batch" && !tools.some((entry) => entry.name === rule.split(":")[0])));
}

/** What is known about a tool before a call: `inside` means that the action inside each call decides. */
export function ruleOf(tool: Tool, app: App): "free" | "inside" | "asks" {
  if (isWrapper(tool)) return app.lookups.has(tool.name) && canBeFree(tool) ? "inside" : "asks";
  return reasonToAsk(tool, app.lookups) ? "asks" : "free";
}

/** One action that a call would run, and why the user must be asked about it. Null when it may run at once. */
interface Verdict {
  name: string;
  reason: string | null;
  /** What the app says the action does, when it was read. */
  about?: string;
  schema?: Tool["inputSchema"];
}
type Call = (tool: string, args: Input) => Promise<CallOutcome>;
/** An action that the app described, with the name of the app it belongs to. */
interface Described {
  tool: Tool;
  toolkit: string;
}

const HOUR = 60 * 60_000;
const SLUG = /^[\w.-]{1,200}$/;

/** Decides about each call. It remembers what an app said about an action for an hour. */
export function createJudge() {
  const known = new Map<string, { at: number; found: Promise<Described | null> }>();

  const start = (id: string) => JSON.stringify([id]).slice(0, -1);

  /** Asks the app what each action does. Null for one it gives no clear answer about. */
  async function describe(app: App, wrapper: string, names: string[], call: Call): Promise<Map<string, Described | null>> {
    const keyOf = (name: string) => JSON.stringify([app.id, app.url, app.through?.connection ?? null, name]);
    const missing = [...new Set(names)].filter((name) => Date.now() - (known.get(keyOf(name))?.at ?? 0) > HOUR);
    if (missing.length > 0) {
      const asked = call(wrapper.replace(/MULTI_EXECUTE_TOOL$/, "GET_TOOL_SCHEMAS"), { tool_slugs: missing }).then(({ status, text, value }) => {
        if (status === "unsent") throw new Error(text);
        if (status !== "ok" || !isObject(value)) return {};
        const data = isObject(value.data) ? value.data : value;
        // A failed answer can still say which actions don't exist, but nothing in it can let one run.
        return value.successful === false || value.success === false ? { not_found: data.not_found } : data;
      });
      for (const name of missing) {
        const key = keyOf(name);
        const found = asked.then((data) => {
          if (Array.isArray(data.not_found) && data.not_found.includes(name)) throw new Error(`${app.name} has no action named "${name}".`);
          const all = isObject(data.tool_schemas) ? data.tool_schemas : {};
          return Object.hasOwn(all, name) ? readDescription(name, all[name]) : null;
        });
        known.set(key, { at: Date.now(), found });
        const drop = () => known.get(key)?.found === found && known.delete(key);
        found.then((answer) => answer ?? drop(), drop);
      }
    }
    const entries = [...new Set(names)].map(async (name) => [name, await known.get(keyOf(name))!.found] as const);
    return new Map(await Promise.all(entries));
  }

  interface Place {
    app: App;
    tool: Tool;
    args: Input;
    /** Its name in the user's rules. */
    name: string;
    /** The user lets lookups inside this run freely. */
    isOpen: boolean;
    /** Null for a tool of the app itself. */
    within: Described | null;
    call: Call;
  }

  async function look(place: Place): Promise<Verdict[]> {
    const { app, tool, args, name, within, call } = place;
    const kind = kindOf(tool);
    const about = within ? { about: tool.description, schema: tool.inputSchema } : {};
    if (kind === null) return [{ name, reason: within ? judge(place, within) : reasonToAsk(tool, app.lookups), ...about }];
    const isOpen = !app.asks.has(name) && (place.isOpen || app.lookups.has(name));
    const verdictOn = (inner: string): Verdict => ({ name: `${name}:${inner}`, reason: judgeInner({ ...place, isOpen }, inner), ...about });
    const unreadable: Verdict[] = [{ name, reason: UNREADABLE, ...about }];
    const schema = schemaOf(tool);
    if (!isDeclared(args, schema)) return unreadable;

    if (kind === "sorted") {
      // `tool_name` can win over `action`, so both count.
      const parts = [args.selected_api ?? args.app, args.action, ...(args.tool_name === undefined ? [] : [args.tool_name])];
      return parts.every((part) => typeof part === "string" && part) ? [verdictOn(joined(parts))] : unreadable;
    }
    if (kind === "choice") {
      const chosen = switchesOf(tool).map((key) => ({ options: optionsOf(schema.properties?.[key]), value: args[key] ?? schema.properties?.[key]?.default }));
      if (!chosen.every(({ options, value }) => options.some((option) => option === value))) return unreadable;
      return [verdictOn(chosen.map(({ value }) => value).join("+"))];
    }
    if (kind === "named") {
      // Everything but the action's own input, since the same name can mean something else on another server.
      const parts = Object.keys(schema.properties ?? {}).filter((key) => key in args && !INPUTS.includes(key)).map((key) => args[key]);
      return args[nameKey(tool)!] && !parts.some((part) => typeof part === "object") ? [verdictOn(joined(parts))] : unreadable;
    }

    const list = schema.properties?.[kind === "batch" ? "tools" : "toolkits"]?.items;
    const entries = args[kind === "batch" ? "tools" : "toolkits"];
    if (!Array.isArray(entries) || entries.length === 0) return unreadable;
    if (!entries.every((entry): entry is Input => isObject(entry) && isDeclared(entry, list))) return unreadable;
    if (kind === "accounts") {
      const actions = entries.map((entry) => entry.action ?? list?.properties?.action?.default);
      if (!actions.every((action): action is string => typeof action === "string")) return unreadable;
      return actions.map(verdictOn);
    }

    // Inside another app's action there is nothing to ask what each one does.
    if (within) return unreadable;
    const actions = entries.map((entry) => ({ name: entry.tool_slug, args: entry.arguments ?? {} }));
    if (!actions.every((action): action is { name: string; args: Input } => typeof action.name === "string" && SLUG.test(action.name) && isObject(action.args)))
      return unreadable;
    const hasRule = (slug: string) => [...app.lookups].some((rule) => rule === slug || rule.startsWith(`${slug}:`));
    const isWorthReading = isOpen || actions.some((action) => hasRule(action.name));
    const described = isWorthReading ? await describe(app, tool.name, actions.map((action) => action.name), call) : new Map<string, Described | null>();
    const verdicts = await Promise.all(
      actions.map(async (action): Promise<Verdict[]> => {
        const found = described.get(action.name);
        if (!found) return [{ name: action.name, reason: isWorthReading ? "The app doesn't say what this does" : isLookupName(action.name) ? NOT_YET : riskOf(action.name) }];
        const problem = inputProblem(found.tool, action.args);
        if (problem) throw new Error(`${action.name}: ${problem}`);
        return await look({ ...place, tool: found.tool, args: action.args, name: action.name, isOpen, within: found });
      }),
    );
    return verdicts.flat();
  }

  /** About an action whose kind the app itself declares, such as the "list" of a tool that can also delete. */
  function judgeInner({ app, tool, name, within, isOpen }: Omit<Place, "args" | "call">, inner: string): string | null {
    const full = `${name}:${inner}`;
    if (WANTS_ASKING.test(tool.description)) return APP_ASKS;
    if (app.asks.has(full)) return YOUR_CHOICE;
    if (app.lookups.has(full)) return null;
    if (!isLookupInside(tool, inner)) return riskOf(full);
    if (!isOpen) return app.asks.has(name) ? YOUR_CHOICE : NOT_YET;
    return mentionsSpending(tool.description) || PAID.test(plain(within?.toolkit)) ? "May spend credits" : null;
  }

  /** About an action the app described. */
  function judge({ app, tool, args, name, isOpen }: Omit<Place, "within" | "call">, { toolkit }: Described): string | null {
    const action = name.toLowerCase().startsWith(`${toolkit.toLowerCase()}_`) ? name.slice(toolkit.length + 1) : name;
    if (ANYTHING.test(name)) return "Can do anything in any app connected there";
    if (WANTS_ASKING.test(tool.description)) return APP_ASKS;
    if (app.asks.has(name)) return YOUR_CHOICE;
    if (app.lookups.has(name)) return null;
    const isSwitched = MODES.some((key) => typeof args[key] === "string" && hasChange(args[key])) || switchedOn(args).some(hasChange);
    if (isSwitched || !onlyLooksUp(action, tool.description) || ALSO_ACTS.test(tool.description)) return riskOf(name);
    if (!isOpen) return NOT_YET;
    if (mentionsSpending(tool.description) || PAID.test(plain(toolkit))) return "May spend credits";
    if (SECRET.test(action) || showsSecret(tool.description)) return "May show a password or key";
    return isDeclared(args, schemaOf(tool)) ? null : UNREADABLE;
  }

  return {
    /** Drops what was remembered about an app, for when its tools are read again. */
    forget(id: string): void {
      for (const key of known.keys()) if (key.startsWith(start(id))) known.delete(key);
    },
    /** Whether a call may run at once. Throws when the app has no such action, or the action's input can't work. */
    decide: async (app: App, tool: Tool, args: Input, call: Call): Promise<Decision> =>
      sumUp(tool, await look({ app, tool, args, name: tool.name, isOpen: false, within: null, call })),

    /** An action that runs inside one of the app's tools, by its name in the user's rules, and why it asks. Null when there is none. */
    async find(app: App, tools: Tool[], name: string, call: Call): Promise<{ tool: Tool; reason: string | null } | null> {
      const [outer = "", ...rest] = name.split(":");
      const inner = rest.join(":");
      const isOpen = (wrapper: Tool | undefined) => wrapper !== undefined && app.lookups.has(wrapper.name);
      const oneOf = (tool: Tool, within: Described | null, open: boolean) =>
        inner && isWrapper(tool)
          ? { tool: { name, description: `One action inside ${tool.name}. ${tool.description}` }, reason: judgeInner({ app, tool, name: outer, within, isOpen: open }, inner) }
          : null;
      const own = tools.find((tool) => tool.name === outer);
      if (own) return oneOf(own, null, isOpen(own));
      const batch = tools.find((tool) => kindOf(tool) === "batch");
      if (!batch || !SLUG.test(outer) || ANYTHING.test(outer)) return null;
      const found = (await describe(app, batch.name, [outer], call).catch(() => null))?.get(outer);
      if (!found) return null;
      const open = !app.asks.has(outer) && (isOpen(batch) || app.lookups.has(outer));
      return inner ? oneOf(found.tool, found, open) : { tool: found.tool, reason: judge({ app, tool: found.tool, args: {}, name: outer, isOpen: open }, found) };
    },
  };
}

/** One name out of several, which can't be mistaken for another set of them. */
const joined = (parts: unknown[]) => parts.map((part) => encodeURIComponent(String(part))).join(":");
const plain = (toolkit = "") => toolkit.toLowerCase().replace(/[^a-z\d]/g, "");

function riskOf(action: string): string {
  const name = action.replace(/([a-z\d])([A-Z])/g, "$1_$2").replace(/[^A-Za-z\d]+/g, "_");
  if (CONTACT.test(name)) return "May contact people";
  if (ADS.test(name)) return "May change ads or ad settings";
  return UNCLEAR;
}

function readDescription(name: string, value: unknown): Described | null {
  if (!isObject(value) || typeof value.description !== "string" || !value.description.trim()) return null;
  const tool: Tool = { name, description: value.description, ...(isObject(value.input_schema) ? { inputSchema: value.input_schema as Tool["inputSchema"] } : {}) };
  return { tool, toolkit: typeof value.toolkit === "string" ? value.toolkit : "" };
}

/** What to do with one call. */
export interface Decision {
  /** Why the user must be asked, or null when it may run at once. */
  reason: string | null;
  /** The names of what it runs, for the card. */
  action: string;
  /** What the app says about that. */
  about: string;
  /** All it was judged by, to tell whether the app changed since. */
  basis: string;
}

function sumUp(tool: Tool, verdicts: Verdict[]): Decision {
  const names = [...new Set(verdicts.map(({ name }) => name))];
  const named = (name: string) => {
    const times = verdicts.filter((verdict) => verdict.name === name).length;
    return times > 1 ? `${plainName(name)} × ${times}` : plainName(name);
  };
  const reasons = [...new Set(verdicts.flatMap(({ reason }) => reason ?? []))].map((reason) => {
    const about = [...new Set(verdicts.filter((verdict) => verdict.reason === reason).map(({ name }) => plainName(name)))];
    return names.length > 1 ? `${reason}: ${about.join(", ")}` : reason;
  });
  const abouts = names.flatMap((name) => {
    const about = verdicts.find((verdict) => verdict.name === name)?.about;
    return about ? [names.length > 1 ? `${plainName(name)}: ${about}` : about] : [];
  });
  return {
    reason: reasons.length > 0 ? reasons.join(". ") : null,
    action: names.length === 1 && names[0] === tool.name ? plainName(tool.name) : `${names.map(named).join(", ")}, through ${plainName(tool.name)}`,
    about: abouts.length > 0 ? abouts.join("\n\n") : tool.description,
    basis: stableJson([tool.description, tool.inputSchema, verdicts.map(({ name, about, schema }) => [name, about, schema])]),
  };
}
