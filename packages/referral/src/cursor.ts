import { z } from "zod";
import { fail } from "./service.js";

/** An opaque cursor of a page: base64url JSON of its last position. */
export const encodeCursor = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/** The position in `cursor`, or `invalid`. */
export function decodeCursor<S extends z.ZodType>(
  cursor: string,
  position: S,
): z.output<S> {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    fail("invalid", "The cursor is not valid.");
  }
  const result = position.safeParse(value);
  if (!result.success) fail("invalid", "The cursor is not valid.");
  return result.data;
}
