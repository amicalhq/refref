import {
  eventIntakeMember,
  identifyMember,
  identifyResponseSchema,
  trackResponseSchema,
  v1ErrorSchema,
  type identifySchema,
  type PurchaseEventIntake,
  type SignupEventIntake,
} from "@refref/api-contracts/v1";
import type { z } from "zod";
/** A signup or purchase fact as the backend gives it; the client adds its `type`. */
export type SignupIntake = Omit<SignupEventIntake, "type">;
export type PurchaseIntake = Omit<PurchaseEventIntake, "type">;
/** A body of `POST /v1/identify` in one of its three forms. */
export type IdentifyInput = z.input<typeof identifySchema>;
/** One call of the plugin. Give it to `RefRefAPIClient.deliver` to send it again. */
export type RefRefDelivery =
  | { operation: "signup"; body: SignupIntake }
  | { operation: "identify"; body: IdentifyInput };

/**
 * A call that RefRef refused or did not answer. `status` is the HTTP status,
 * and `code` the code of the error body; both are undefined when no response
 * came (a network failure or a timeout).
 */
export class RefRefAPIError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "RefRefAPIError";
  }
}

const attemptTimeoutMs = 3000;
// The waits before the second and the third attempt.
const retryDelaysMs = [100, 400];
/** No response, a server error, or a rate limit: the same call can succeed later. */
const transient = (error: unknown) =>
  error instanceof RefRefAPIError &&
  (error.status === undefined || error.status === 429 || error.status >= 500);

/**
 * The backend client of the RefRef API. Every call is safe to send again, so
 * a call that gets no response, a server error, or a rate limit is tried up
 * to three times, each with a 3-second timeout.
 */
export class RefRefAPIClient {
  private readonly apiUrl: string;
  constructor(
    private readonly apiKey: string,
    apiUrl: string,
  ) {
    this.apiUrl = apiUrl.replace(/\/$/, "");
  }
  private async attempt<T>(path: string, body: unknown, schema: z.ZodType<T>) {
    let response: Response;
    try {
      response = await fetch(`${this.apiUrl}${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Api-Key": this.apiKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(attemptTimeoutMs),
      });
    } catch (error) {
      throw new RefRefAPIError(
        `RefRef ${path} got no response`,
        undefined,
        undefined,
        { cause: error },
      );
    }
    if (!response.ok) {
      const envelope = v1ErrorSchema.safeParse(
        await response.json().catch(() => undefined),
      ).data;
      throw new RefRefAPIError(
        `RefRef ${path} failed with status ${response.status}`,
        response.status,
        envelope?.error.code,
      );
    }
    return schema.parse(await response.json());
  }
  private async post<T>(
    path: string,
    body: unknown,
    schema: z.ZodType<T>,
  ): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.attempt(path, body, schema);
      } catch (error) {
        const delay = retryDelaysMs[attempt];
        if (delay === undefined || !transient(error)) throw error;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }
  /** One route accepts every event type. */
  private async track(body: unknown) {
    return this.post(
      "/v1/track/events",
      eventIntakeMember(body).parse(body),
      trackResponseSchema,
    );
  }
  trackSignup(payload: SignupIntake) {
    return this.track({ ...payload, type: "signup" });
  }
  trackPurchase(payload: PurchaseIntake) {
    return this.track({ ...payload, type: "purchase" });
  }
  /** `POST /v1/identify`. */
  async identify(body: IdentifyInput) {
    return this.post(
      "/v1/identify",
      identifyMember(body).parse(body),
      identifyResponseSchema,
    );
  }
  /** Sends a call of the plugin again, for example one that `onError` kept. */
  deliver(delivery: RefRefDelivery) {
    return delivery.operation === "signup"
      ? this.trackSignup(delivery.body)
      : this.identify(delivery.body);
  }
}
