export interface SchemaValidationResult {
  valid: boolean;
  errors: string[];
  schemaHint: string;
}

interface JsonSchemaProperty {
  type?: string;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  items?: JsonSchemaProperty;
  description?: string;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
  minItems?: number;
  maxItems?: number;
}

function getSchemaProps(inputSchema?: Record<string, unknown>): {
  properties: Record<string, JsonSchemaProperty>;
  required: Set<string>;
} {
  if (!inputSchema || typeof inputSchema !== 'object') {
    return { properties: {}, required: new Set() };
  }
  const rawProps = inputSchema.properties;
  const properties =
    rawProps && typeof rawProps === 'object' && !Array.isArray(rawProps)
      ? (rawProps as Record<string, JsonSchemaProperty>)
      : {};
  const required = new Set(
    Array.isArray(inputSchema.required) ? inputSchema.required.map(String) : [],
  );
  return { properties, required };
}

export function formatSchemaHint(inputSchema?: Record<string, unknown>, maxProps = 8): string {
  const { properties, required } = getSchemaProps(inputSchema);
  const entries = Object.entries(properties).slice(0, maxProps);
  if (entries.length === 0) return '';
  const parts = entries.map(([key, prop]) => {
    const typeLabel =
      typeof prop?.type === 'string'
        ? prop.type
        : Array.isArray(prop?.enum)
          ? `enum(${prop.enum.map(String).join('|')})`
          : 'any';
    return `${key}${required.has(key) ? '*' : ''}:${typeLabel}`;
  });
  return `{${parts.join(', ')}}`;
}

function matchesType(value: unknown, expectedType: string): boolean {
  if (expectedType === 'string') return typeof value === 'string';
  if (expectedType === 'boolean') return typeof value === 'boolean';
  if (expectedType === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (expectedType === 'integer') return typeof value === 'number' && Number.isInteger(value);
  if (expectedType === 'array') return Array.isArray(value);
  if (expectedType === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
  return true;
}

/**
 * Validates tool arguments strictly against the discovered MCP JSON Schema
 * before dispatching to desk-mcp. Never guesses or silently rewrites arguments.
 */
export function validateToolArgs(
  inputSchema: Record<string, unknown> | undefined,
  args: Record<string, unknown>,
): SchemaValidationResult {
  const { properties, required } = getSchemaProps(inputSchema);
  const schemaHint = formatSchemaHint(inputSchema);
  const errors: string[] = [];

  for (const reqKey of required) {
    if (args[reqKey] === undefined || args[reqKey] === null) {
      const prop = properties[reqKey];
      const expected = prop?.type ? ` (${prop.type})` : '';
      errors.push(`Missing required parameter "${reqKey}"${expected}.`);
    }
  }

  const validateValue = (value: unknown, prop: JsonSchemaProperty, key: string): void => {
    if (typeof prop.type === 'string' && !matchesType(value, prop.type)) {
      const actual = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
      errors.push(`Invalid type for "${key}": expected ${prop.type}, received ${actual}.`);
      return;
    }
    if (Array.isArray(prop.enum) && !prop.enum.includes(value)) {
      errors.push(`Invalid value for "${key}": expected one of [${prop.enum.map(String).join(', ')}].`);
    }
    if (typeof value === 'string' && typeof prop.minLength === 'number' && value.trim().length < prop.minLength) {
      errors.push(`Parameter "${key}" must be a non-empty string (minLength ${prop.minLength}).`);
    }
    if (typeof value === 'number') {
      if (typeof prop.minimum === 'number' && value < prop.minimum) {
        errors.push(`Parameter "${key}" must be >= ${prop.minimum} (received ${value}).`);
      }
      if (typeof prop.maximum === 'number' && value > prop.maximum) {
        errors.push(`Parameter "${key}" must be <= ${prop.maximum} (received ${value}).`);
      }
    }
    if (Array.isArray(value)) {
      if (typeof prop.minItems === 'number' && value.length < prop.minItems) errors.push(`Parameter "${key}" requires at least ${prop.minItems} items.`);
      if (typeof prop.maxItems === 'number' && value.length > prop.maxItems) errors.push(`Parameter "${key}" supports at most ${prop.maxItems} items.`);
      if (prop.items) value.forEach((item, index) => validateValue(item, prop.items!, `${key}[${index}]`));
    }
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const nested = value as Record<string, unknown>;
      const nestedProps = prop.properties ?? {};
      for (const requiredKey of prop.required ?? []) {
        if (nested[requiredKey] === undefined || nested[requiredKey] === null) errors.push(`Missing required parameter "${key}.${requiredKey}".`);
      }
      for (const [nestedKey, nestedValue] of Object.entries(nested)) {
        const nestedProp = nestedProps[nestedKey];
        if (!nestedProp) {
          if (prop.additionalProperties === false) errors.push(`Unknown parameter "${key}.${nestedKey}". Allowed: ${Object.keys(nestedProps).join(', ')}.`);
          continue;
        }
        validateValue(nestedValue, nestedProp, `${key}.${nestedKey}`);
      }
    }
  };

  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue;
    const prop = properties[key];
    if (!prop) {
      if (Object.keys(properties).length > 0 || inputSchema?.additionalProperties === false) {
        errors.push(`Unknown parameter "${key}". Allowed parameters: ${schemaHint}.`);
      }
      continue;
    }
    validateValue(value, prop, key);
    if (Array.isArray(value) && prop.items?.type && !prop.items.properties) {
      for (let i = 0; i < value.length; i++) {
        if (!matchesType(value[i], prop.items.type)) {
          errors.push(`Parameter "${key}[${i}]" must be ${prop.items.type}.`);
          break;
        }
      }
    }
  }

  return { valid: errors.length === 0, errors, schemaHint };
}
