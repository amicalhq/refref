import { z } from "zod";
import type {
  AppsV1ErrorCode,
  ConsoleOperation,
  ConsoleRequest,
  ConsoleResponse,
} from "@refref/api-contracts/apps/v1";

/**
 * A refusal of core, from the `/apps/v1` error body
 * `{ error: { code, message, details?, requestId? } }`.
 */
export class ConsoleError extends Error {
  constructor(
    readonly status: number,
    readonly code: AppsV1ErrorCode,
    message: string,
    /** The request id of core. A problem report gives it. */
    readonly requestId?: string,
    /** The field issues: `path` names the field, such as `slug`. */
    readonly details: { path: string; message: string }[] = [],
  ) {
    super(message);
    this.name = "ConsoleError";
  }
}

export interface ConsoleClientOptions {
  /** The origin of core. */
  baseURL: string;
  fetch?: typeof fetch;
}

export type ConsoleClient = <Operation extends ConsoleOperation>(
  workspaceId: string,
  operation: Operation,
  input: ConsoleRequest<Operation>,
  projectId?: string,
) => Promise<ConsoleResponse<Operation>>;

/**
 * A typed client of the Console REST API of core. It encodes
 * the request with the operation's contract, sends it with
 * the session cookie of core, and parses the response with the contract. A
 * refusal becomes a `ConsoleError`. `workspaceId` is the Workspace of
 * the calling page; every route names it in its path, so a
 * request never acts in a Workspace that the page does not show.
 */
export function createConsoleClient({
  baseURL,
  fetch: send = (...args) => fetch(...args),
}: ConsoleClientOptions): ConsoleClient {
  return async function consoleClient<Operation extends ConsoleOperation>(
    workspaceId: string,
    operation: Operation,
    input: ConsoleRequest<Operation>,
    projectId?: string,
  ) {
    // Load the contract registry when the client is used. Settings that use
    // Better Auth do not need every Console request and response schema.
    const { appsV1Prefix, consoleContracts, consoleRoutes, pathParams } =
      await import("@refref/api-contracts/apps/v1");
    const { method, path } = consoleRoutes[operation];
    const contract = consoleContracts[operation];
    // TypeScript reads `contract` as the union of all contracts.
    const wire: unknown = z.encode(contract.request as z.ZodType, input);
    const fields = { ...(wire as Record<string, unknown>) };
    let route: string = path;
    for (const name of pathParams(path)) {
      const value =
        name === "workspaceId"
          ? workspaceId
          : name === "projectId"
            ? projectId
            : fields[name];
      delete fields[name];
      if (typeof value !== "string")
        throw new Error(`${operation} needs the path parameter ${name}`);
      route = route.replace(`:${name}`, encodeURIComponent(value));
    }
    const url = new URL(`${appsV1Prefix}${route}`, baseURL);
    if (method === "GET")
      // An optional field without a value sends no parameter.
      for (const [name, value] of Object.entries(fields).filter(
        (field) => field[1] !== undefined,
      ))
        url.searchParams.set(name, String(value));
    const response = await send(url, {
      method,
      credentials: "include",
      ...(method === "GET"
        ? {}
        : {
            headers: { "content-type": "application/json" },
            body: JSON.stringify(fields),
          }),
    });

    if (!response.ok) throw await errorOf(response);
    const body: unknown = await response.json();
    return z.parse(
      contract.response as z.ZodType,
      body,
    ) as ConsoleResponse<Operation>;
  };
}

/**
 * The `ConsoleError` of a refused response. A body that is not the
 * `/apps/v1` error body, or that has another code, is a server failure.
 */
async function errorOf(response: Response) {
  const { appsV1ErrorSchema } = await import("@refref/api-contracts/apps/v1");
  const body: unknown = await response.json().catch(() => undefined);
  const envelope = appsV1ErrorSchema.safeParse(body);
  if (!envelope.success)
    return new ConsoleError(
      response.status,
      "INTERNAL_SERVER_ERROR",
      `The request failed with status ${response.status}.`,
    );
  const { code, message, requestId, details } = envelope.data.error;
  return new ConsoleError(response.status, code, message, requestId, details);
}
