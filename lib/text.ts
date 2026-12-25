export const MAX_OUTPUT = 20_000;

/** A usual rule of thumb: four characters to a token. */
export const tokens = (text: string) => Math.round(text.length / 4);

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const firstSentence = (text: string) => text.replace(/\s+/g, " ").split(/(?<=\.)\s/)[0]!.slice(0, 200);

/** Spells out invisible and direction-changing characters, so the card can't mislead. */
export function showHidden(text: string): string {
  return text.replace(
    /[\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

export function clip(text: string, isFull: boolean, limit = MAX_OUTPUT, more = "the same command with --full"): string {
  if (isFull || text.length <= limit) return text;
  return `${text.slice(0, limit)}\n… cut at ${limit} of ${text.length} characters. For the rest: ${more}`;
}
