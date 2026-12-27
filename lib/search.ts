import type { Tool } from "./gate";

/** What a word in each place says about a tool. Its name says the most. */
const WEIGHT = { name: 5, first: 2, rest: 0.6, family: 1.5, initials: 1, app: 0.6 };
/** Below this part of the best score, a tool is only a distant match. */
const CLOSE = 0.35;
const SMALL_WORDS = new Set("a an and are as at by do does for from how i in is it my of on or our that the their this to what which with your".split(" "));

const VERBS = new Set("list get read find search fetch create add update set delete remove manage show view run".split(" ").map((word) => stem(word)));

/** Cuts the ending off, so that "rankings", "ranked" and "rank" are one word. */
function stem(word: string): string {
  const cut = word.replace(/ies$/, "y").replace(/(?<=\w{3})(ings?|ers?|ed|es|s)$/, "");
  return cut.replace(/(?<=\w{3})e$/, "").replace(/([b-df-hj-np-tv-z])\1$/, "$1");
}
const splitUp = (text: string): string[] =>
  text
    .normalize("NFC")
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map(stem);

interface Indexed {
  /** How much each word says about the tool. */
  weights: Map<string, number>;
  family: string;
  /** What its name is about, without the verb and the start it shares with others. */
  subject: string[];
}
function indexed(tool: Tool): Indexed {
  const weights = new Map<string, number>();
  const add = (words: string[], weight: number) => {
    for (const word of new Set(words)) weights.set(word, (weights.get(word) ?? 0) + weight);
  };
  const [first = "", ...rest] = tool.description.split(/(?<=[.:])\s/);
  const name = splitUp(tool.name);
  // A long name says a little less with each word.
  add(name, WEIGHT.name / Math.sqrt(Math.max(name.length, 2) / 2));
  add(splitUp(first), WEIGHT.first);
  add(splitUp(rest.join(" ")), WEIGHT.rest);
  const subject = name.slice(1).filter((word) => !VERBS.has(word));
  return { weights, family: /^[a-z\d]+/.exec(tool.name.toLowerCase())?.[0] ?? "", subject: subject.length > 0 ? subject : name };
}

/**
 * Up to `limit` tools, best match first. The more of the words a tool has the better, and a
 * rare word counts for more than a common one. `unknown` are the words no tool has at all.
 */
export function search<Entry extends { tool: Tool; appName: string }>(entries: Entry[], words: string[], limit: number) {
  const asked = words.join(" ");
  const wanted = [...new Set(splitUp(asked))].filter((word) => !SMALL_WORDS.has(word));
  const met = new Set<string>();
  const tools = entries.map((entry) => {
    const { family, ...rest } = indexed(entry.tool);
    return { entry, ...rest, initials: family, family: `${entry.appName}\n${family}`, app: new Set(splitUp(entry.appName)) };
  });

  // Tools that start alike belong together, and some leave out what the rest say: `ppc_list_campaigns`
  // never mentions Google Ads, but half of the `ppc_` tools do.
  const families = new Map<string, { size: number; uses: Map<string, number>; meaning: Set<string> }>();
  for (const { entry, initials, family, weights } of tools) {
    const found = families.get(family) ?? { size: 0, uses: new Map<string, number>(), meaning: new Set<string>() };
    families.set(family, found);
    for (const word of spelledOut(initials, entry.tool.description)) found.meaning.add(word);
    found.size += 1;
    for (const word of wanted) if (weights.has(word)) found.uses.set(word, (found.uses.get(word) ?? 0) + 1);
  }
  const share = (family: string, word: string) => {
    const { size, uses } = families.get(family)!;
    return size < 3 ? 0 : (uses.get(word) ?? 0) / size;
  };

  const rarity = new Map(
    wanted.map((word) => [word, Math.log(1 + tools.length / (1 + tools.filter(({ weights }) => weights.has(word)).length))]),
  );
  const most = [...rarity.values()].reduce((sum, value) => sum + value, 0) || 1;
  const exact = asked.trim().toLowerCase();
  const scored = tools
    .map(({ entry, weights, family, subject, app }) => {
      let score = 0;
      let covered = 0;
      for (const word of wanted) {
        const weight =
          (weights.get(word) ?? 0) +
          WEIGHT.family * share(family, word) +
          (families.get(family)!.meaning.has(word) ? WEIGHT.initials : 0) +
          (app.has(word) ? WEIGHT.app : 0);
        if (weight > 0) met.add(word);
        if (weight >= WEIGHT.rest) covered += rarity.get(word)!;
        score += rarity.get(word)! * (weight / (weight + 2));
      }
      score *= (covered / most) ** 2;
      // `list_campaigns` before `get_campaign_location_targeting`, which is about more than was asked.
      score *= 0.7 + 0.3 * (subject.filter((word) => rarity.has(word)).length / subject.length);
      if (entry.tool.hints?.readOnlyHint) score *= 1.1; // a lookup is the usual first step
      if (entry.tool.name.toLowerCase() === exact) score += 100;
      return { entry, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.entry.tool.name.localeCompare(b.entry.tool.name));
  const close = scored.filter(({ score }) => score >= scored[0]!.score * CLOSE);
  const unknown = asked.split(/\s+/).filter((word) => splitUp(word).some((part) => wanted.includes(part) && !met.has(part)));
  return { matches: close.slice(0, limit).map(({ entry }) => entry), total: close.length, unknown };
}

/** What initials stand for, when a description writes it out: "Google Search Console" is the `gsc` in `gsc_get_pages`. */
function spelledOut(initials: string, description: string): string[] {
  if (initials.length < 2 || initials.length > 4) return [];
  const phrase = new RegExp([...initials].map((letter) => `\\b${letter.toUpperCase()}[a-z]+`).join("\\s+"));
  return splitUp(phrase.exec(description)?.[0] ?? "");
}
