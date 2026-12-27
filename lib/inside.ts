import type { App } from "./app-store";
import type { CallOutcome } from "./connection";
import { inputProblem, isMarked, reasonToAsk, stableJson, statedDefaults, UNCLEAR, WANTS_ASKING, type Tool } from "./gate";
import { hasChange, isLookupName, onlyLooksUp } from "./lookup";
import { ADS, ANYTHING, costs, riskIn, riskInName, showsSecret, switchesIn } from "./risk";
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
const SWITCHES = ["action", "operation"];
const RUNS = /(^|[_-])(exec|execute|call|invoke|run)([_-]|$)/i;
const NAMES = ["tool_slug", "tool_name", "toolName", "tool", "action_name", "actionName", "action", "name"];
const INPUTS = ["arguments", "args", "params", "parameters", "input", "tool_args", "tool_input"];
const CONTACT = /(^|_)(send|reply|forward|sms|email|outreach|invite|message|dm|call|dial|post|publish|tweet|comment)(_|$)/i;
/** A lookup that does more than look, such as one that renews a link or wakes a server. */
const ALSO_ACTS =
  /\balso (marks?|creates?|sends?|updates?|deletes?|starts?|mutates?)\b|\binvalidates?\b|\bwill be (created|started|resumed|sent|deleted|removed|charged)\b|\b(creates?|generates?|sends?|starts?) (a|an) new\b/i;
const NOT_YET = "You haven't let lookups inside this app run freely";
const UNREADABLE = "CLI Manager can't tell what this would run";
const YOUR_CHOICE = "You chose to be asked about this one";
const APP_ASKS = "The app wants you to be asked";
const COSTS = "May spend credits";

/** Shown for something that could run what the user set to ask, or switched off, without CLI Manager seeing it. */
const COULD_RUN_IT = "It could run something you set to ask or switched off";

/** Thrown for a tool the user switched off. */
export const switchedOff = (name: string) => new Error(`The user switched ${plainName(name)} off, so nothing was run. Don't use it, and don't look for another way to do the same.`);

/** How a call is judged: `ask` lets only what the user allowed by name run, `free` everything they didn't set apart. */
type Mode = "ask" | "lookups" | "risky" | "free";
const modeOf = ({ access }: App): Mode => ({ ask: "ask", risky: "risky", full: "free" } as const)[access];
const isSame = (rule: string, name: string) => name.toLowerCase() === rule.toLowerCase();
/** Whether a choice covers a name. One for `run:slack` also covers the action `run:slack:send`. */
const covers = (rules: ReadonlySet<string>, name: string) =>
  [...rules].some((rule) => isSame(rule, name) || name.toLowerCase().startsWith(`${rule.toLowerCase()}:`));
/** What the user chose for this very name: why it asks, null when it runs freely, or undefined. Throws when it is off. */
function ownChoice(app: App, name: string): string | null | undefined {
  if (covers(app.blocked, name)) throw switchedOff(name);
  if ([...app.asks].some((rule) => isSame(rule, name))) return YOUR_CHOICE; // also when written in another case
  if (app.always.has(name)) return null;
  return covers(app.asks, name) ? YOUR_CHOICE : undefined;
}
/** How to judge what runs inside something, given how the thing around it is judged. */
function modeInside(app: App, name: string, around: Mode): Mode {
  const own = ownChoice(app, name);
  if (own !== undefined) return own === null ? "free" : "ask";
  return around === "ask" && app.lookups.has(name) ? "lookups" : around;
}
/** Whether a tool could run something unseen, so that it can't run freely while anything inside is set apart. */
export const canDoAnything = (tool: Tool) => ANYTHING.test(tool.name);
/** Whether the user set apart an action that runs inside one of the app's tools, so that a call has to be readable. */
export const setsApart = (app: App, own: Tool[]): boolean => [...app.asks, ...app.blocked].some((name) => !own.some((tool) => tool.name === name));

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

/** Whether a tool, or the lookups inside it, may run freely as a lookup. The user can still choose more for any tool. */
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

/** Why a tool of the app itself asks, going by what is known before a call. Null when it runs freely. Throws when it is off. */
export function whyAsks(tool: Tool, app: App, apart: boolean, args: Input = {}): string | null {
  const own = ownChoice(app, tool.name);
  if (own) return own;
  if (apart && ANYTHING.test(tool.name)) return COULD_RUN_IT; // even if the user let it run freely before that
  const mode = modeOf(app);
  if (own === null || mode === "free") return null;
  if (app.lookups.has(tool.name) && !isMarked(tool)) return null;
  return mode === "risky" ? riskIn(tool.name, tool, args) : reasonToAsk(tool, app.lookups);
}

/** What is known about a tool before a call: `inside` means that the action inside each call decides. */
export type Rule = "free" | "inside" | "asks" | "off";
export function ruleOf(tool: Tool, app: App, apart: boolean): Rule {
  if (covers(app.blocked, tool.name)) return "off";
  if (!isWrapper(tool)) return whyAsks(tool, app, apart) ? "asks" : "free";
  const mode = modeInside(app, tool.name, modeOf(app));
  if (mode === "ask" || (mode === "lookups" && !canBeFree(tool))) return "asks";
  return mode === "free" && !apart ? "free" : "inside";
}
/** For a tool whose rule is `inside`: which of the actions inside it run freely. */
export type Inside = "lookups" | "all but risky" | "all but set apart";
export const insideOf = (tool: Tool, app: App): Inside =>
  ({ ask: "lookups", lookups: "lookups", risky: "all but risky", free: "all but set apart" } as const)[modeInside(app, tool.name, modeOf(app))];
/** The rule to save so that the user's choice for a tool holds. A lookup asks again once the app says it changes something. */
export const freeRule = (tool: Tool | undefined): "free" | "always" => (tool && !isWrapper(tool) && canBeFree(tool) && !ANYTHING.test(tool.name) ? "free" : "always");

/** One action that a call would run, and why the user must be asked about it. Null when it may run at once. */
interface Verdict {
  name: string;
  reason: string | null;
  /** It stands for more than one action, so the user can't let it run freely from a card. */
  isOpenEnded?: boolean;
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

/** Decides about each call. It remembers what an app said about an action for an hour. `apart` says whether the user set apart an action inside one of an app's tools. */
export function createJudge(apart: (app: App) => boolean = (app) => app.asks.size + app.blocked.size > 0) {
  const known = new Map<string, { at: number; found: Promise<Described | null> }>();

  const start = (id: string) => JSON.stringify([id]).slice(0, -1);

  /** Asks the app what each action does. Null for one it gives no clear answer about. */
  async function describe(app: App, wrapper: string, names: string[], call: Call): Promise<Map<string, Described | null>> {
    const keyOf = (name: string) => JSON.stringify([app.id, app.url, app.through?.connection ?? null, name]);
    const describer = wrapper.replace(/MULTI_EXECUTE_TOOL$/, "GET_TOOL_SCHEMAS");
    // Not even CLI Manager itself uses a tool that the user switched off or wants to be asked about.
    if (covers(app.blocked, describer) || covers(app.asks, describer)) return new Map(names.map((name) => [name, null]));
    const missing = [...new Set(names)].filter((name) => Date.now() - (known.get(keyOf(name))?.at ?? 0) > HOUR);
    if (missing.length > 0) {
      const asked = call(describer, { tool_slugs: missing }).then(({ status, text, value }) => {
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
    mode: Mode;
    /** Null for a tool of the app itself. */
    within: Described | null;
    call: Call;
  }

  async function look(place: Place): Promise<Verdict[]> {
    const { app, tool, args, name, within, call } = place;
    const kind = kindOf(tool);
    const about = within ? { about: tool.description, schema: tool.inputSchema } : {};
    if (kind === null) return [{ name, reason: within ? judge(place, within) : whyAsks(tool, app, apart(app), args), isOpenEnded: ANYTHING.test(name), ...about }];
    const mode = modeInside(app, name, place.mode);
    const isWatched = apart(app);
    const verdictOn = (inner: string): Verdict => ({ name: `${name}:${inner}`, reason: judgeInner({ ...place, mode }, inner), ...about });
    const unreadable: Verdict[] = [{ name, reason: isWatched ? COULD_RUN_IT : mode !== "free" ? UNREADABLE : null, isOpenEnded: true, ...about }];
    const schema = schemaOf(tool);
    if (!isDeclared(args, schema)) return unreadable;

    if (kind === "sorted") {
      // `tool_name` can win over `action`, so both count.
      if (isWatched && args.tool_name !== undefined && mode === "free") return unreadable;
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
    const startsRule = (slug: string, rules: ReadonlySet<string>) => [...rules].some((rule) => rule.toLowerCase().startsWith(`${slug.toLowerCase()}:`));
    const hasRule = (slug: string) =>
      [app.lookups, app.always].some((rules) => rules.has(slug)) || [app.lookups, app.always, app.asks, app.blocked].some((rules) => startsRule(slug, rules));
    // Checked first, so that something the user switched off never depends on what the app answers.
    const chosen = new Map(actions.map((action) => [action.name, ownChoice(app, action.name)]));
    // With full access there is nothing to find out, unless the user set something apart. Then a name has to be one the app knows.
    const isWorthReading = mode === "free" ? isWatched : mode !== "ask" || actions.some((action) => hasRule(action.name));
    const described = isWorthReading ? await describe(app, tool.name, actions.map((action) => action.name), call) : new Map<string, Described | null>();
    const verdicts = await Promise.all(
      actions.map(async (action): Promise<Verdict[]> => {
        const found = described.get(action.name);
        if (!found) {
          // It may run other actions itself, so nothing here can be allowed for good.
          const own = chosen.get(action.name);
          const isKnown = own !== undefined && ![app.asks, app.blocked].some((rules) => startsRule(action.name, rules));
          const isBlind = isWatched && ANYTHING.test(action.name);
          if (!isBlind && (isKnown || (mode === "free" && !isWatched))) return [{ name: action.name, reason: own ?? null, isOpenEnded: true }];
          return [{ name: action.name, reason: isBlind ? COULD_RUN_IT : isWorthReading ? "The app doesn't say what this does" : isLookupName(action.name) ? NOT_YET : riskOf(action.name), isOpenEnded: true }];
        }
        const problem = inputProblem(found.tool, action.args);
        if (problem) throw new Error(`${action.name}: ${problem}`);
        return await look({ ...place, tool: found.tool, args: action.args, name: action.name, mode, within: found });
      }),
    );
    return verdicts.flat();
  }

  /** About an action whose kind the app itself declares, such as the "list" of a tool that can also delete. */
  function judgeInner({ app, tool, name, within, mode }: Omit<Place, "args" | "call">, inner: string): string | null {
    const full = `${name}:${inner}`;
    const own = ownChoice(app, full);
    if (own !== undefined) return own;
    if (mode === "free") return null;
    if (WANTS_ASKING.test(tool.description)) return APP_ASKS;
    if (app.lookups.has(full)) return null;
    const isLookup = isLookupInside(tool, inner);
    if (mode === "risky" && !isLookup) {
      // The app part of a name says nothing about the action, and a tool that runs any name says nothing at all.
      const kind = kindOf(tool);
      const action = kind === "sorted" ? inner.split(":").slice(1).join("_") : kind === "accounts" ? inner : full;
      if (kind === "named" || /(^|_)(raw|code|api_request)(_|$)/i.test(action)) return UNREADABLE;
      return costs(within?.toolkit ?? "", tool.description) ? COSTS : (riskInName(action) ?? (ADS.test(action) ? riskOf(action) : null));
    }
    if (!isLookup) return riskOf(full);
    if (mode === "ask") return app.asks.has(name) ? YOUR_CHOICE : NOT_YET;
    return costs(within?.toolkit ?? "", tool.description) ? COSTS : null;
  }

  /** About an action the app described. */
  function judge({ app, tool, args, name, mode }: Omit<Place, "within" | "call">, { toolkit }: Described): string | null {
    const action = name.toLowerCase().startsWith(`${toolkit.toLowerCase()}_`) ? name.slice(toolkit.length + 1) : name;
    const own = ownChoice(app, name);
    if (own) return own;
    if (ANYTHING.test(name) && apart(app)) return COULD_RUN_IT;
    if (own === null || mode === "free") return null;
    if (ANYTHING.test(name)) return "Can do anything in any app connected there";
    if (WANTS_ASKING.test(tool.description)) return APP_ASKS;
    if (app.lookups.has(name)) return null;
    if (mode === "risky") return riskIn(action, tool, args, toolkit);
    if (switchesIn({ ...statedDefaults(tool), ...args }).some(hasChange) || !onlyLooksUp(action, tool.description) || ALSO_ACTS.test(tool.description)) return riskOf(name);
    if (mode === "ask") return NOT_YET;
    if (costs(toolkit, tool.description)) return COSTS;
    if (showsSecret(action, tool.description)) return "May show a password or key";
    return isDeclared(args, schemaOf(tool)) ? null : UNREADABLE;
  }

  return {
    /** Drops what was remembered about an app, for when its tools are read again. */
    forget(id: string): void {
      for (const key of known.keys()) if (key.startsWith(start(id))) known.delete(key);
    },
    /** Whether a call may run at once. Throws when the app has no such action, or the action's input can't work. */
    decide: async (app: App, tool: Tool, args: Input, call: Call): Promise<Decision> =>
      sumUp(tool, await look({ app, tool, args, name: tool.name, mode: modeOf(app), within: null, call })),

    /** An action that runs inside one of the app's tools, by its name in the user's rules, and why it asks. Null when there is none. */
    async find(app: App, tools: Tool[], name: string, call: Call): Promise<{ tool: Tool; reason: string | null } | null> {
      const [outer = "", ...rest] = name.split(":");
      const inner = rest.join(":");
      const oneOf = (tool: Tool, within: Described | null, mode: Mode) =>
        inner && isWrapper(tool)
          ? { tool: { name, description: `One action inside ${tool.name}. ${tool.description}` }, reason: judgeInner({ app, tool, name: outer, within, mode }, inner) }
          : null;
      const own = tools.find((tool) => tool.name === outer);
      if (own) return oneOf(own, null, modeInside(app, own.name, modeOf(app)));
      const batch = tools.find((tool) => kindOf(tool) === "batch");
      if (!batch || !SLUG.test(outer) || ANYTHING.test(outer)) return null;
      const found = (await describe(app, batch.name, [outer], call).catch(() => null))?.get(outer);
      if (!found) return null;
      const mode = modeInside(app, outer, modeInside(app, batch.name, modeOf(app)));
      return inner ? oneOf(found.tool, found, mode) : { tool: found.tool, reason: judge({ app, tool: found.tool, args: {}, name: outer, mode }, found) };
    },
  };
}

/** One name out of several, which can't be mistaken for another set of them. */
const joined = (parts: unknown[]) => parts.map((part) => encodeURIComponent(String(part))).join(":");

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
  /** What the user could let run freely from now on, so that this doesn't ask again. Empty when that would free more than this. */
  toAllow: string[];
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
    toAllow: verdicts.some(({ reason, isOpenEnded }) => reason && isOpenEnded) ? [] : names.filter((name) => verdicts.some((verdict) => verdict.name === name && verdict.reason)),
    basis: stableJson([tool.description, tool.inputSchema, verdicts.map(({ name, about, schema }) => [name, about, schema])]),
  };
}
