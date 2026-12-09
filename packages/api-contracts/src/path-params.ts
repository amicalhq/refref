/** The names of the `:name` segments of a route path, in path order. */
export const pathParams = (path: string) =>
  path
    .split("/")
    .filter((segment) => segment.startsWith(":"))
    .map((segment) => segment.slice(1));

/**
 * `path` with each `:name` segment replaced by its encoded value. A missing
 * value throws, so a renamed parameter never leaves a literal `:name`.
 */
export function fillPath(path: string, values: Record<string, string>) {
  return pathParams(path).reduce((filled, name) => {
    const value = values[name];
    if (value === undefined)
      throw new Error(`${path} needs the path parameter ${name}`);
    return filled.replace(`:${name}`, encodeURIComponent(value));
  }, path);
}
