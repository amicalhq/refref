import { apiErrorSchema } from "@refref/api-contracts";

/**
 * The error of an API error body, or undefined when the response has
 * another body or no JSON.
 */
export async function apiErrorOf(response: Response) {
  const body = apiErrorSchema.safeParse(
    await response.json().catch(() => undefined),
  );
  return body.success ? body.data.error : undefined;
}
