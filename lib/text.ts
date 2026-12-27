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

const MAX_SHAPE = 5_000;
/** What is in some data: every field, with the first entry of each list and how many there are. */
function shape(value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) {
    if (value.length <= 20 && value.every((entry) => entry === null || typeof entry !== "object")) return value.map((entry) => shape(entry, depth));
    return [shape(value[0], depth + 1), `× ${value.length}`];
  }
  if (value && typeof value === "object")
    return depth > 5 ? "{…}" : Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, shape(entry, depth + 1)]));
  return typeof value === "string" && value.length > 40 ? `${value.slice(0, 40)}…` : value;
}

/**
 * An answer that is saved under `id`. One that is too long to print comes as its shape, or its
 * start, with how to read the rest without asking the app again.
 */
export function brief(text: string, id: string, isFull: boolean, isTool = false): string {
  if (isFull || text.length <= MAX_OUTPUT) return text;
  const data = parse(text);
  const isData = Boolean(data) && typeof data === "object";
  const pick = isData ? "return data.…" : "return data.slice(…)";
  const start = isData ? JSON.stringify(shape(data)).slice(0, MAX_SHAPE) : text.slice(0, MAX_OUTPUT);
  return [
    isData ? `The answer has ${text.length} characters, too long to print. Its shape:` : `The first ${MAX_OUTPUT} of ${text.length} characters:`,
    start,
    "",
    "All of it is saved, so don't ask the app again. Pick out what you need, or print everything:",
    isTool ? `  cli_manager_code({ script: "${pick}", data: "${id}" })` : `  bb cli-manager code '${pick}' --data ${id}`,
    `  bb cli-manager result ${id} --full`,
  ].join("\n");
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
