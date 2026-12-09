import type { trackResponseSchema } from "@refref/api-contracts/v1";
import type { z } from "zod";
import type { RefRefDelivery, SignupIntake } from "./utils/api-client";

export type SignupTrackingPayload = SignupIntake;
export type TrackingResponse = z.infer<typeof trackResponseSchema>;
/** The signup that the resolver names. The plugin adds the Project, the
 * time of the account or group creation (unless the resolver gives
 * `occurredAt`), and the handle of the browser. */
export type SignupTrackingData = Omit<SignupIntake, "projectId" | "identify">;
export interface SignupUser {
  id: string;
  email?: string;
  name?: string;
}
export interface SignupOrganization {
  id: string;
  name: string;
  slug: string;
}
interface CommonOptions {
  apiKey: string;
  /** The RefRef API, for example `https://api.example.com`. */
  apiUrl: string;
  projectId: string;
  /** The `Domain` of the server-set `refref_handle` cookie. The default is
   * the registrable domain of the base URL, the domain that the landing
   * script uses by default. Give the same value as the `data-cookie-domain`
   * of the landing script when it sets one. */
  cookieDomain?: string;
  /** Called when a call to RefRef fails after its retries, or when the
   * resolver throws (then `delivery` is undefined). Sign-up never fails for
   * RefRef. Keep `delivery` to send it again later with
   * `RefRefAPIClient.deliver`. The default logs the error. */
  onError?(error: unknown, delivery?: RefRefDelivery): void | Promise<void>;
}
interface PersonOptions {
  /**
   * When the person counts as signed up:
   * - `account-created` (default): at the creation of the account, in one
   *   call that also identifies the browser's handle.
   * - `email-verified`: the signup follows when the email of the account is
   *   first verified. The account creation identifies the browser's handle to
   *   a reference that only the creator's own email verification resolves;
   *   another proof of the email identifies the browser that gives it. An
   *   account that is verified when it is created signs up at once. Use it
   *   for a Project that pays referrer Rewards.
   */
  milestone?: "account-created" | "email-verified";
  /** Name the participant of the signup by kind and external ID. The optional
   * actor is the individual who signed up. Return the same participant for
   * every call about one user. */
  resolveSignup(input: {
    user: SignupUser;
    request: Request | undefined;
  }): Promise<SignupTrackingData>;
}
interface GroupOptions {
  /** The participant is the group: the creation of an organization (the
   * Better Auth organization plugin) is the signup of the group, and
   * identifies the creator's browser to the group. */
  milestone: "group-created";
  /** Name the group participant of the organization. The optional actor is
   * the individual who created it. */
  resolveSignup(input: {
    user: SignupUser;
    organization: SignupOrganization;
    request: Request | undefined;
  }): Promise<SignupTrackingData>;
}
export type RefRefPluginOptions = CommonOptions &
  (PersonOptions | GroupOptions);
