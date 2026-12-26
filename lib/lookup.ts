const words = (list: string) => new Set(list.split(" "));

/** Words that say an action only looks something up. */
const READS = words("get list fetch search find read retrieve lookup view show describe count inspect browse");
/** The same, in what an app writes about an action. */
const READS_IN_TEXT = words("return provide check query poll look identify download display extract");

/** Words that say an action does something. One of these anywhere in a name is enough to ask. */
const CHANGES = words(
  "accept activate add allow append approve apply archive assign attach authorize ban boost buy cancel clear clone confirm connect convert " +
    "create deactivate decline delete deny deploy detach destroy dial disable disconnect dismiss drop duplicate edit enable enrich enroll exec execute expire extend " +
    "finalize forward generate grant import initiate insert install invoke join launch leave lock login logout manage mark merge modify move mute overwrite patch " +
    "pause pin promote provision publish purge push put recycle redeliver redeploy reject remove rename reopen reorder replace resend reset resolve restart " +
    "restore resume retry revoke rewrite rollback rotate save send set solve stop submit subscribe suspend swap sync terminate transcribe translate trash " +
    "unarchive unassign unblock undelete undo unfollow uninstall unlink unlock unmute unpin unpublish unset unshare unsubscribe update upgrade upsert write",
);
/** These name a thing as often as an act, so they only count where an act would stand: first, or after "and", "or" or "then". */
const EITHER = words(
  "block book call charge close comment copy dispatch draft email export follow invite like link message open order pay ping post process purchase " +
    "record refresh refund register reply report request reserve run scan schedule share sms star start track transfer trigger tweet upload watch",
);
const JOINS = words("and or then");

export const split = (text: string) =>
  text
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z\d]+/)
    .map((word) => word.replace(/v\d+$/, "")) // DELETEV1
    .filter(Boolean);

/** `lists` → `list`, `fetching` → `fetch`, `retries` → `retry`: how a description writes the same words. */
const plainForms = (word: string) => [
  word,
  ...(word.endsWith("s") ? [word.slice(0, -1), word.replace(/es$/, ""), word.replace(/ies$/, "y")] : []),
  ...(word.endsWith("ing") ? [word.slice(0, -3), `${word.slice(0, -3)}e`] : []),
];

/** What the first telling word of a text says: that it reads, that it acts, or nothing. */
function firstVerb(description: string): "reads" | "acts" | null {
  for (const word of split(description.slice(0, 400))) {
    const forms = plainForms(word);
    if (forms.some((form) => READS.has(form) || READS_IN_TEXT.has(form))) return "reads";
    if (forms.some((form) => CHANGES.has(form) || EITHER.has(form))) return "acts";
  }
  return null;
}

/** Whether a name has a word that always means a change, such as `find_or_create`. */
export const hasChange = (name: string): boolean => split(name).some((word) => CHANGES.has(word));

/** Whether a name such as `FETCH_EMAILS` or `getRows` says that nothing changes. A name it doesn't know, doesn't. */
export function isLookupName(name: string): boolean {
  const parts = split(name);
  const first = parts.find((word) => READS.has(word) || CHANGES.has(word) || EITHER.has(word));
  if (!first || !READS.has(first)) return false;
  return !parts.some((word, index) => CHANGES.has(word) || (EITHER.has(word) && JOINS.has(parts[index - 1] ?? "")));
}

/**
 * Whether an action only looks something up, going by its name and what the app
 * says about it. Both have to agree, and anything unclear counts as a no.
 */
export function onlyLooksUp(name: string, description: string): boolean {
  if (!isLookupName(name) || !description.trim()) return false;
  const verb = firstVerb(description);
  return verb === "reads" || (verb === null && READS.has(split(name)[0]!));
}
