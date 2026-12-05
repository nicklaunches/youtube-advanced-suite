/**
 * The JSON Schema subset the MCP tools use for their arguments (draft 2020-12 keywords): `type`, `properties`,
 * `required`, `additionalProperties: false`, `enum`, `minimum`, `maximum`, `minLength`, `maxLength`, `pattern`,
 * `items`, `minItems`, `maxItems` and `uniqueItems`. Annotations such as `description` and `default` are ignored here.
 */
export interface JsonSchema {
  type?: "object" | "string" | "integer" | "number" | "boolean" | "array";
  description?: string;
  default?: unknown;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: false;
  enum?: readonly (string | number | boolean)[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  format?: string;
  items?: JsonSchema;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
}

export interface ObjectSchema extends JsonSchema {
  type: "object";
  properties: Record<string, JsonSchema>;
  additionalProperties: false;
}

const typeOf = (v: unknown): string =>
  v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v;

function matchesType(type: NonNullable<JsonSchema["type"]>, v: unknown): boolean {
  if (type === "integer") return typeof v === "number" && Number.isInteger(v);
  if (type === "number") return typeof v === "number" && Number.isFinite(v);
  if (type === "object") return typeof v === "object" && v !== null && !Array.isArray(v);
  if (type === "array") return Array.isArray(v);
  return typeof v === type;
}

/** The first problem with `value`, as a sentence naming the argument, or null when it conforms. */
export function validate(schema: JsonSchema, value: unknown, path = "arguments"): string | null {
  if (schema.type && !matchesType(schema.type, value))
    return `${path} must be ${schema.type === "integer" ? "a whole number" : `a ${schema.type}`} (got ${typeOf(value)})`;
  if (schema.enum && !schema.enum.includes(value as string | number | boolean))
    return `${path} must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(", ")}`;
  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) return `${path} must be at least ${schema.minimum}`;
    if (schema.maximum !== undefined && value > schema.maximum) return `${path} must be at most ${schema.maximum}`;
  }
  if (typeof value === "string") {
    const length = [...value].length;
    if (schema.minLength !== undefined && length < schema.minLength)
      return `${path} must have at least ${schema.minLength} character${schema.minLength === 1 ? "" : "s"}`;
    if (schema.maxLength !== undefined && length > schema.maxLength)
      return `${path} must have at most ${schema.maxLength} characters`;
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, "u").test(value))
      return `${path} has the wrong shape${schema.format === "date" ? " (use YYYY-MM-DD)" : ""}`;
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems)
      return `${path} must have at least ${schema.minItems} item${schema.minItems === 1 ? "" : "s"}`;
    if (schema.maxItems !== undefined && value.length > schema.maxItems)
      return `${path} must have at most ${schema.maxItems} items`;
    if (schema.uniqueItems && new Set(value.map((v) => JSON.stringify(v))).size !== value.length)
      return `${path} must not repeat an item`;
    if (schema.items)
      for (const [i, item] of value.entries()) {
        const p = validate(schema.items, item, `${path}[${i}]`);
        if (p) return p;
      }
  }
  if (schema.type === "object" && typeof value === "object" && value !== null) {
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (obj[key] === undefined) return `${path}.${key} is required`;
    for (const [key, v] of Object.entries(obj)) {
      const sub = schema.properties?.[key];
      if (!sub) {
        if (schema.additionalProperties === false)
          return `${path}.${key} is not an argument of this tool (known: ${Object.keys(schema.properties ?? {}).join(", ") || "none"})`;
        continue;
      }
      const p = validate(sub, v, `${path}.${key}`);
      if (p) return p;
    }
  }
  return null;
}
