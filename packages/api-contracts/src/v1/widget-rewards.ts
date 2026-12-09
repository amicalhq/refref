import {
  benefitKinds,
  minorUnitsSchema,
  referralCurrencySchema,
  referralIdentifierSchema,
  referralInstantSchema,
  signedMinorUnitsSchema,
  widgetReferralStatuses,
  widgetRewardStatuses,
} from "@refref/types";
import { z } from "zod";
import { rewardCustomSchema, rewardDiscountSchema } from "./program-offer";

/**
 * The Rewards tab of the Widget: the referrals of the participant that the
 * Widget JWT names, where it is the referrer, and the Rewards that credit
 * it, in the referral Program of the token. A request never names a
 * participant, a Project, or a Program, and a response never
 * names another participant.
 */

const id = referralIdentifierSchema;

/**
 * `GET /v1/widget/referrals` and `GET /v1/widget/rewards`; the token needs
 * the `widget:read` scope. `cursor` is the `nextCursor` of the page before;
 * `limit` is 1 to 50 items, 20 by default.
 */
export const widgetActivityQuerySchema = z.strictObject({
  cursor: z.string().min(1).max(2048).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type WidgetActivityQuery = z.input<typeof widgetActivityQuerySchema>;

const nextCursor = z.string().nullable();

/**
 * A referral of the participant. `label` is a short form of the referee's
 * name ("Maya R."), or null when the Project gave no name or the Program
 * turned names off; never an email or an ID. `rewardCount` counts the
 * Rewards of the participant for this referee that are not voided.
 */
export const widgetReferralSchema = z.object({
  id,
  date: referralInstantSchema,
  label: z.string().nullable(),
  status: z.enum(widgetReferralStatuses),
  rewardCount: z.int().min(0),
});
export type WidgetReferral = z.output<typeof widgetReferralSchema>;

export const widgetReferralsResponseSchema = z.object({
  items: z.array(widgetReferralSchema),
  nextCursor,
});
export type WidgetReferralsResponse = z.output<
  typeof widgetReferralsResponseSchema
>;

/**
/** A Reward that credits the participant, as the referrer or as the referee. */
export const widgetRewardSchema = z.object({
  id,
  date: referralInstantSchema,
  role: z.enum(["referrer", "referee"]),
  referralId: id.nullable(),
  benefitKind: z.enum(benefitKinds),
  money: z
    .object({
      amountMinor: minorUnitsSchema,
      netAmountMinor: signedMinorUnitsSchema,
      currency: z.string(),
      currencyExponent: z.int(),
    })
    .nullable(),
  discount: rewardDiscountSchema.nullable(),
  custom: rewardCustomSchema.nullable(),
  status: z.enum(widgetRewardStatuses),
});
export type WidgetReward = z.output<typeof widgetRewardSchema>;

/**
 * The totals of the participant in the Program. Only the first page (no
 * `cursor`) has them. `earned` sums the net amounts of the money Rewards by
 * currency; `latestRewardAt` is the newest Reward that is not voided.
 */
export const widgetRewardsSummarySchema = z.object({
  referralCount: z.int().min(0),
  rewardCount: z.int().min(0),
  earned: z.array(
    z.object({
      currency: referralCurrencySchema,
      currencyExponent: z.int(),
      netAmountMinor: signedMinorUnitsSchema,
    }),
  ),
  latestRewardAt: referralInstantSchema.nullable(),
});
export type WidgetRewardsSummary = z.output<typeof widgetRewardsSummarySchema>;

export const widgetRewardsResponseSchema = z.object({
  summary: widgetRewardsSummarySchema.nullable(),
  items: z.array(widgetRewardSchema),
  nextCursor,
});
export type WidgetRewardsResponse = z.output<
  typeof widgetRewardsResponseSchema
>;
