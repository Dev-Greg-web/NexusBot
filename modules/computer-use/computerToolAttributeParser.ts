export interface ComputerToolAttributes {
  name?: string;
  args?: string;
  invalid: boolean;
  reason?: 'missing_name' | 'unsupported_attributes' | 'duplicate_attribute' | 'malformed_attribute_syntax';
  attributeNames: string[];
  missingAttributes: string[];
  unsupportedAttributes: string[];
  safeContext: string;
}

export function readComputerToolAttributes(source: string): ComputerToolAttributes {
  const values: Record<string, string> = {};
  const names: string[] = [];
  const unsupported: string[] = [];
  let duplicate = false;
  let index = 0;
  while (index < source.length) {
    while (/\s|\/$/.test(source[index] ?? '') && index < source.length) index++;
    if (index >= source.length) break;
    const keyMatch = /^[a-z][a-z0-9_-]*/i.exec(source.slice(index));
    if (!keyMatch) return result('malformed_attribute_syntax', names, values, unsupported);
    const key = keyMatch[0].toLowerCase();
    names.push(key);
    index += keyMatch[0].length;
    while (/\s/.test(source[index] ?? '')) index++;
    if (source[index] !== '=') return result('malformed_attribute_syntax', names, values, unsupported);
    index++;
    while (/\s/.test(source[index] ?? '')) index++;
    const quote = source[index];
    if (quote !== '"' && quote !== "'") return result('malformed_attribute_syntax', names, values, unsupported);
    index++;
    const end = source.indexOf(quote, index);
    if (end < 0) return result('malformed_attribute_syntax', names, values, unsupported);
    if (Object.hasOwn(values, key)) duplicate = true;
    values[key] = source.slice(index, end);
    if (!['name', 'args'].includes(key)) unsupported.push(key);
    index = end + 1;
  }
  const reason = duplicate ? 'duplicate_attribute' : unsupported.length ? 'unsupported_attributes' : !values.name?.trim() ? 'missing_name' : undefined;
  return result(reason, names, values, unsupported);
}

function result(
  reason: ComputerToolAttributes['reason'],
  attributeNames: string[],
  values: Record<string, string>,
  unsupportedAttributes: string[],
): ComputerToolAttributes {
  const safeNames = [...new Set(attributeNames)].slice(0, 12);
  const safeUnsupported = [...new Set(unsupportedAttributes)].slice(0, 12);
  return {
    name: values.name,
    args: values.args,
    invalid: Boolean(reason),
    reason,
    attributeNames: safeNames,
    missingAttributes: values.name?.trim() ? [] : ['name'],
    unsupportedAttributes: safeUnsupported,
    safeContext: `<computer_tool ${safeNames.map((key) => `${key}="[redacted]"`).join(' ')}>` .slice(0, 360),
  };
}
