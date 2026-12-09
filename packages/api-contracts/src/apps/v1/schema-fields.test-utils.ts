/**
 * The property names of each object in a JSON Schema, at every depth, each
 * with the property that holds the object (`""` at the top): the fields that
 * a response can send.
 */
export function fieldsOf(
  node: unknown,
  parent = "",
): { parent: string; key: string }[] {
  if (typeof node !== "object" || node === null) return [];
  // An array gives its items as entries.
  const entries: [string, unknown][] = Object.entries(node);
  return entries.flatMap(([key, value]) => {
    if (key !== "properties" || typeof value !== "object" || value === null)
      return fieldsOf(value, parent);
    const properties: [string, unknown][] = Object.entries(value);
    return properties.flatMap(([field, schema]) => [
      { parent, key: field },
      ...fieldsOf(schema, field),
    ]);
  });
}
