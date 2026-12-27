import type { Tool } from "./gate";

/** Longer than this, the optional input that comes last is only counted. */
const MAX = 500;
interface Schema {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  anyOf?: Schema[];
  oneOf?: Schema[];
  items?: Schema;
  properties?: Record<string, Schema>;
  required?: string[];
  minimum?: number;
  maximum?: number;
}

/** ` 10 to 100`, for a number that has to be in between. */
const limits = ({ minimum, maximum }: Schema): string =>
  maximum !== undefined ? (minimum === undefined ? ` up to ${maximum}` : ` ${minimum} to ${maximum}`) : minimum !== undefined && minimum > 1 ? ` from ${minimum}` : "";

function typeOf(schema: Schema | undefined, depth = 0): string {
  if (!schema || typeof schema !== "object") return "any";
  if (schema.const !== undefined) return JSON.stringify(schema.const);
  if (schema.enum) return schema.enum.slice(0, 12).map((value) => JSON.stringify(value)).join(" | ") + (schema.enum.length > 12 ? " | …" : "");
  const choices = schema.anyOf ?? schema.oneOf;
  if (choices) return [...new Set(choices.filter(({ type }) => type !== "null").map((choice) => typeOf(choice, depth)))].join(" | ") || "null";
  const type = Array.isArray(schema.type) ? schema.type.filter((name) => name !== "null").join(" | ") : schema.type;
  if (type === "array") {
    const item = typeOf(schema.items, depth);
    return item.includes(" | ") ? `(${item})[]` : `${item}[]`;
  }
  if (schema.properties && depth < 2) return fields(schema, depth + 1);
  return type === "integer" || type === "number" ? `${type}${limits(schema)}` : (type ?? "any");
}

function fields({ properties = {}, required = [] }: Schema, depth: number): string {
  const entries = Object.entries(properties);
  const rank = ([name]: [string, unknown]) => (required.includes(name) ? 0 : 1);
  const parts = entries
    .sort((a, b) => rank(a) - rank(b))
    .map(([name, schema]) => `${/^[\w$]+$/.test(name) ? name : JSON.stringify(name)}${required.includes(name) ? "" : "?"}: ${typeOf(schema, depth)}`);
  if (parts.length === 0) return "{}";
  let length = 0;
  const fits = parts.filter((part, index) => (length += part.length + 2) <= MAX || required.includes(entries[index]![0]));
  const left = parts.length - fits.length;
  return `{ ${[...fits, ...(left > 0 ? [`… ${left} more optional`] : [])].join(", ")} }`;
}

/** What a tool takes, such as `{ site_id: integer, page?: integer }`. */
export const inputOf = (tool: Tool): string => fields((tool.inputSchema ?? {}) as Schema, 0);

/** How a script calls a tool, such as `searchatlas.se_get_organic({ site_id: integer, page?: integer })`. */
export function signature(app: string, tool: Tool): string {
  const name = /^[A-Za-z_$][\w$]*$/.test(tool.name) ? `.${tool.name}` : `[${JSON.stringify(tool.name)}]`;
  const input = inputOf(tool);
  return `${app}${name}(${input === "{}" ? "" : input})`;
}
