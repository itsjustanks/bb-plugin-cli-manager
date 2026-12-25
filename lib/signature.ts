import type { Tool } from "./gate";

const MAX = 700;
interface Schema {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  anyOf?: Schema[];
  oneOf?: Schema[];
  items?: Schema;
  properties?: Record<string, Schema>;
  required?: string[];
}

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
  return type ?? "any";
}

function fields({ properties = {}, required = [] }: Schema, depth: number): string {
  const entries = Object.entries(properties);
  const rank = ([name]: [string, unknown]) => (required.includes(name) ? 0 : 1);
  const parts = entries
    .sort((a, b) => rank(a) - rank(b))
    .map(([name, schema]) => `${/^[\w$]+$/.test(name) ? name : JSON.stringify(name)}${required.includes(name) ? "" : "?"}: ${typeOf(schema, depth)}`);
  return parts.length > 0 ? `{ ${parts.join(", ")} }` : "{}";
}

/** How a script calls a tool, such as `searchatlas.se_get_organic({ site_id: integer, page?: integer })`. */
export function signature(app: string, tool: Tool): string {
  const name = /^[A-Za-z_$][\w$]*$/.test(tool.name) ? `.${tool.name}` : `[${JSON.stringify(tool.name)}]`;
  const input = fields((tool.inputSchema ?? {}) as Schema, 0);
  return `${app}${name}(${input === "{}" ? "" : input.length > MAX ? `${input.slice(0, MAX)}…` : input})`;
}
