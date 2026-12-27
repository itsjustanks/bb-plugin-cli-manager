// What still asks in an app the user set to "ask only about risky things".
import { mentionsSpending, statedDefaults, WANTS_ASKING, type Tool } from "./gate";
import { hasChange, isLookupName, onlyLooksUp, split } from "./lookup";

/** These run code or call any address, so what they do can't be told. */
export const ANYTHING = /(^|_)(REMOTE_WORKBENCH|REMOTE_BASH_TOOL|PROXY_EXECUTE|MULTI_EXECUTE_TOOL)$/i;
/** An input like this can turn a tool that sounds like a lookup into something else. */
const MODES = ["action", "operation", "method", "mode"];
/** Apps that charge for the lookup itself, which their descriptions rarely say. */
const PAID =
  /^(custom)?(ahrefs|apify|apollo|brightdata|browserbase|clearbit|dataforseo|exa(?!m)|firecrawl|hunter|lusha|moz(?!i)|peopledatalabs|perplexity|prospeo|rocketreach|scrapingbee|searchapi|searchatlas|semrush|serpapi|similarweb|snovio|tavily|zoominfo)/;
/** Apps where any change is about money. */
const MONEY = /^(stripe|paypal|square|wise|razorpay|ramp|brex|mercury|coinbase)/i;
/** Naming people here, as in a calendar event, sends them an invitation. */
const GUESTS = /^(attendees?|invitees?|guests?)(_|$)/i;
export const ADS = /(^|_)(google|meta|facebook|tiktok|linkedin|reddit)?ads(_|$)|(^|_)(ad|ppc|adset|campaign|budget)(_|$)/i;
const SECRET = /(^|_)(secrets?|passwords?|tokens?|credentials?|api_keys?)(_|$)/i;
const SECRET_IN_TEXT =
  /\b(passwords?|passphrases?|credentials?|secrets?|api[ -]?keys?|(access|auth(entication|orization)?|bearer|refresh|session|bot|api|installation) tokens?|private keys?|signing keys?|connection strings?)\b/i;
/** A sentence about what the call itself needs, or about what it leaves out. */
const ONLY_NEEDS =
  /\b(needs?|needed|requires?|required|requiring|must|scopes?|permissions?|without|excluded?|excluding|redacted|never|not|cannot|encrypt\w*|public|works with|fine-grained|identified by|authenticated by|using|validates?|(key|token|credentials?) (is|are) (used|valid|associated))\b/i;
/** A link that anyone who has it can open. */
const OPEN_LINK = /(links?|urls?)\b[^.]*\bwithout (authenticat|(a )?log[ -]?in|logging in|signing in)/i;

const words = (list: string) => new Set(list.split(" "));
const DELETES = words("delete remove trash purge destroy drop wipe erase clear reset revoke uninstall terminate cancel unsubscribe overwrite empty");
const SPENDS = words("buy purchase pay payment charge refund transfer payout checkout order subscribe boost withdraw deposit provision renew subscription");
/** Words that always mean that something reaches other people, or goes live. */
const REACHES = words("send resend forward publish republish broadcast notify share grant dial submit approve deploy redeploy deployment release merge outreach tweet retweet dm sms invite");
/** Words for a thing that others see. Making one reaches them, while marking or moving one doesn't. */
const SEEN = words("reply post comment message call invitation announcement mail");
const TIDIES = words("mark modify move archive unarchive star unstar label pin unpin mute unmute read edit update tag untag upload draft");
/** Giving a person or a key a way in. */
const GIVES = words("add create set assign enable update modify change patch replace");
const A_WAY_IN = words("member collaborator permission access role acl guest admin token key secret webhook");
const NEW_USER = /(^|_)(add|create)_(an?_|new_)?users?($|_(to|for|in|on|with)(_|$))/;
const RUNS_CODE = words("exec execute eval sql shell bash command script query migration dispatch rerun");

/** What an app writes about something that reaches others, or can't be taken back. */
const REACHES_IN_TEXT =
  /\b(sends?|sending|notif(y|ies)|publish(es|ing)?|invites?|e-?mails? (the|an?|to|all|every)|posts? (an?|the|to|on)|goes live|makes? (it|them|this|the \w+) (public|live))\b/i;
const FINAL_IN_TEXT = /\b(permanent(ly)?|irreversibl[ey]|(can ?not|can['’]t) be (undone|reversed|recovered|restored)|no undo)\b/i;
const DENIED = /\b(not?|never|without|cannot|(does|do|will|is|are|can|wo)n['’]t|nothing|instead of|unless|before you)\b/i;

const singular = (word: string) => (word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word);
const inName = (parts: string[], list: Set<string>) => parts.some((word) => list.has(word) || list.has(singular(word)));
const says = (description: string, what: RegExp) =>
  description.split(/(?<=[.!?:;])\s+|\n+/).some((sentence) => what.test(sentence) && !DENIED.test(sentence.slice(0, what.exec(sentence)!.index)));

/** Whether what an app says about an action means that the answer can hold a password, key or open link. */
export const showsSecret = (name: string, description: string) =>
  SECRET.test(name) ||
  OPEN_LINK.test(description) ||
  description
    .replace(/\bwhen you need to\b/gi, "to")
    .split(/(?<=[.!?:;])\s+|\n+/)
    .some((sentence) => SECRET_IN_TEXT.test(sentence) && !ONLY_NEEDS.test(sentence));

export const costs = (toolkit: string, description: string) => mentionsSpending(description) || PAID.test(toolkit.toLowerCase().replace(/[^a-z\d]/g, ""));

/** The names of the inputs that are switched on, at any depth. */
const switchedOn = (value: unknown): string[] =>
  value && typeof value === "object" ? Object.entries(value).flatMap(([key, entry]) => (entry === true ? [key] : switchedOn(entry))) : [];
/** What the input itself asks for, such as `method: "DELETE"` or `send_now: true`. */
export const switchesIn = (args: Record<string, unknown>): string[] => [...MODES.flatMap((key) => (typeof args[key] === "string" ? [args[key]] : [])), ...switchedOn(args)];

/** Why a name alone says that an action is risky, or null. */
export function riskInName(name: string): string | null {
  const parts = split(name);
  // Many apps call it archiving when something goes to the bin.
  if (inName(parts, DELETES) || parts[0] === "archive") return "May delete something";
  const isDraft = inName(parts, words("draft"));
  if (inName(parts, REACHES)) return "May contact people or go live";
  if (inName(parts, SEEN) && !isDraft && !inName(parts, TIDIES)) return "May contact people or go live";
  if ((inName(parts, GIVES) && inName(parts, A_WAY_IN)) || NEW_USER.test(parts.join("_"))) return "May give someone access";
  if (inName(parts, SPENDS)) return "May spend money or credits";
  if (inName(parts, RUNS_CODE) || /(^|_)re_run(_|$)/.test(parts.join("_"))) return "May run code or commands";
  return null;
}

/**
 * Why an action asks when the user only wants to hear about risky things: ones
 * that delete, contact people, go live, spend, touch ads, show a password or run
 * code. Null for the rest, such as saving a draft. It goes by the name, the input
 * and what the app says. What an app says nothing about asks.
 */
export function riskIn(action: string, tool: Tool, args: Record<string, unknown>, toolkit = ""): string | null {
  const { description, hints } = tool;
  if (ANYTHING.test(tool.name)) return "Can do anything";
  if (WANTS_ASKING.test(description)) return "The app wants you to be asked";
  if (!description.trim()) return "The app doesn't say what this does";
  if (costs(toolkit, description)) return "May spend money or credits";
  if (showsSecret(action, description)) return "May show a password or key";
  // Left out, a flag such as `delete_after` still does what the app says it does by default.
  const inInput = switchesIn({ ...statedDefaults(tool), ...args }).filter((name) => !isLookupName(name)).map(riskInName).find(Boolean);
  if (inInput) return inInput;
  const isLookup = hints?.readOnlyHint === true || onlyLooksUp(action, description);
  if (isLookup && !hasChange(action)) return null;
  const named = riskInName(action);
  if (named) return named;
  const hasGuests = Object.entries(args).some(([key, value]) => GUESTS.test(key) && (Array.isArray(value) ? value.length > 0 : Boolean(value)));
  if (hasGuests || /^dpr_/.test(action) || says(description, REACHES_IN_TEXT)) return "May contact people or go live";
  if (MONEY.test(toolkit)) return "May spend money or credits";
  if (/ads$/i.test(toolkit) || ADS.test(action.replace(/([a-z\d])([A-Z])/g, "$1_$2").replace(/[^A-Za-z\d]+/g, "_"))) return "May change ads or ad settings";
  if (says(description, FINAL_IN_TEXT) || inName(split(description).slice(0, 1), DELETES)) return "May delete something";
  return hints?.destructiveHint === true ? "The app says it can replace or delete something" : null;
}
