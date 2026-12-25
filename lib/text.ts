export const MAX_OUTPUT = 20_000;

/** A usual rule of thumb: four characters to a token. */
export const tokens = (text: string) => Math.round(text.length / 4);

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const firstSentence = (text: string) => text.replace(/\s+/g, " ").split(/(?<=\.)\s/)[0]!.slice(0, 200);

/**
 * Spells out every character that is invisible, looks like an ordinary space or
 * changes direction, so two different inputs never look the same on the card.
 */
export function showHidden(text: string): string {
  return text.replace(/[\p{Default_Ignorable_Code_Point}\p{C}\p{Z}\u2800]/gu, (character) => {
    if (character === " " || character === "\n" || character === "\t") return character;
    const code = character.codePointAt(0)!.toString(16);
    return code.length > 4 ? `\\u{${code}}` : `\\u${code.padStart(4, "0")}`;
  });
}

export function clip(text: string, isFull: boolean, limit = MAX_OUTPUT, more = "the same command with --full"): string {
  if (isFull || text.length <= limit) return text;
  return `${text.slice(0, limit)}\n… cut at ${limit} of ${text.length} characters. For the rest: ${more}`;
}

/** Null when the text isn't JSON. */
export function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** A name that an app or an agent made up can't add lines to the card. */
export const plainName = (name: string) => (/^[\w./:-]+$/.test(name) ? name : JSON.stringify(name));
