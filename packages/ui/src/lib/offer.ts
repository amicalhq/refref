import type { ProgramOffer, WidgetOffer } from "@refref/api-contracts/v1";
import {
  customRewardPhrase,
  formatCount,
  formatMinor,
  percent,
} from "@refref/ui/lib/format";

/**
 * The offer of a Program in words: the Widget text for a customer who
 * refers friends. The server sends the offer as data; these helpers write
 * the text, so the amount, duration, and cap phrases are the same on every
 * surface.
 */

/** The event of a rule, in the third person singular and plural. */
const eventPhrases: Record<string, { one: string; they: string }> = {
  signup: { one: "signs up", they: "sign up" },
  purchase: { one: "makes a purchase", they: "make a purchase" },
};

/** An event in words: `custom_trial_started` → "completes trial started". */
function eventPhrase(type: string) {
  const known = eventPhrases[type];
  if (known) return known;
  const name =
    type
      .replace(/^custom_/, "")
      .replace(/_+/g, " ")
      .trim() || type;
  return { one: `completes ${name}`, they: `complete ${name}` };
}

/** Money that reads short when it is whole: "$50", not "$50.00"; else "$49.50". */
function compactMoney(amount: bigint, currency: string, exponent: number) {
  const unit = 10n ** BigInt(exponent);
  if (amount % unit === 0n)
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(Number(amount / unit));
  return formatMinor(amount, currency, exponent);
}

/** The fixed amount of a rule: "$6.00", or "-" while it is unknown. */
const fixedAmount = (offer: ProgramOffer, compact = false) => {
  if (offer.fixedAmountMinor === null || offer.currency === null) return "-";
  const exponent = offer.currencyExponent ?? 2;
  const amount = BigInt(offer.fixedAmountMinor);
  // A whole amount reads shorter in a headline.
  return compact
    ? compactMoney(amount, offer.currency, exponent)
    : formatMinor(amount, offer.currency, exponent);
};

/** "$6.00 in cash", "10% of the purchase in account credit", "20% off". */
function offerReward(offer: ProgramOffer) {
  if (offer.calculation === "fixed_quantity")
    return customRewardPhrase(offer.quantity ?? 0, offer.unit);
  const rate = offer.rateBps === null ? "-" : percent(offer.rateBps);
  if (offer.calculation === "percentage_discount") return `${rate} off`;
  const how = offer.benefitKind === "cash" ? "in cash" : "in account credit";
  if (offer.calculation === "percentage")
    return `${rate} of the purchase ${how}`;
  return `${fixedAmount(offer)} ${how}`;
}

/** The short value of a rule for a headline: "$50", "20% off", "10% back". */
function shortReward(offer: ProgramOffer) {
  if (offer.calculation === "fixed_quantity")
    return customRewardPhrase(offer.quantity ?? 0, offer.unit);
  const rate = offer.rateBps === null ? "-" : percent(offer.rateBps);
  if (offer.calculation === "percentage_discount") return `${rate} off`;
  if (offer.calculation === "percentage") return `${rate} back`;
  return fixedAmount(offer, true);
}

/**
 * "once per customer", "on each purchase for 12 months". A discount is
 * earned once, and its duration is how long the code lasts: "for 3 months",
 * "on every payment".
 */
function offerDuration(offer: ProgramOffer, who: string) {
  if (
    offer.calculation === "percentage_discount" &&
    offer.durationMode !== "once"
  )
    return offer.durationMode === "fixed"
      ? `for ${offer.durationMonths ?? "-"} months`
      : "on every payment";
  if (offer.durationMode === "fixed")
    return `on each purchase for ${offer.durationMonths ?? "-"} months`;
  if (offer.durationMode === "lifetime") return "on every purchase";
  return `once per ${who}`;
}

/** ", up to 3 times", or nothing without a cap. */
function offerCap(offer: ProgramOffer) {
  const max = offer.maxRewardsPerBeneficiary;
  return max === null
    ? ""
    : `, up to ${formatCount(max)} ${max === 1 ? "time" : "times"}`;
}

/** The reward of a referee rule: a rate is "of their purchase". */
function refereeReward(offer: ProgramOffer) {
  const reward = offerReward(offer);
  return offer.calculation === "percentage"
    ? reward.replace(" of the purchase", " of their purchase")
    : reward;
}

/**
 * A referee rule in words, after `lead`: the reward, and when it applies. A
 * discount that lasts names its duration and its event, as a code lasts
 * that long; another reward names its event or its duration.
 */
function refereeText(offer: ProgramOffer, lead: string) {
  const when = `when they ${eventPhrase(offer.eventType).they}`;
  const applies =
    offer.durationMode === "once"
      ? when
      : offer.calculation === "percentage_discount"
        ? `${offerDuration(offer, "friend")} ${when}`
        : offerDuration(offer, "friend");
  return `${lead} ${refereeReward(offer)} ${applies}`;
}

/** The one primary rule of a side, or undefined for none or several. */
function onePrimary(rules: ProgramOffer[]) {
  const primary = rules.filter((rule) => rule.purpose === "primary");
  return primary.length === 1 ? primary[0] : undefined;
}

/**
 * The Widget headline from the primary rules: "Give $50, get $50" when both
 * sides have one, "Get $50 for each friend who signs up" for the referrer
 * only, "Give your friends 20% off" for the referee only. It never says
 * "Give" without a referee rule. Null when the primary rules do not fit one
 * line; the Widget then keeps its configured title.
 */
export function offerHeadline(offer: WidgetOffer) {
  const referrer = onePrimary(offer.referrer);
  const referee = onePrimary(offer.referee);
  const severalReferrer =
    !referrer && offer.referrer.some((rule) => rule.purpose === "primary");
  const severalReferee =
    !referee && offer.referee.some((rule) => rule.purpose === "primary");
  if (severalReferrer || severalReferee) return null;
  if (referrer && referee)
    return `Give ${shortReward(referee)}, get ${shortReward(referrer)}`;
  if (referrer)
    return `Get ${shortReward(referrer)} for each friend who ${eventPhrase(referrer.eventType).one}`;
  if (referee) return `Give your friends ${shortReward(referee)}`;
  return null;
}

/** The short launcher text from the offer: "Get $50", or null. */
export function offerTriggerText(offer: WidgetOffer) {
  const referrer = onePrimary(offer.referrer);
  if (referrer) return `Get ${shortReward(referrer)}`;
  const referee = onePrimary(offer.referee);
  return referee ? `Give ${shortReward(referee)}` : null;
}

/** A referee rule to the referrer: "Your friend gets 20% off when they sign up." */
function refereeStep(offer: ProgramOffer) {
  return `${refereeText(offer, "Your friend gets")}.`;
}

/** A referrer rule to a customer: "When your friend makes a purchase, you get $50.00 in cash, once per friend." */
function referrerStep(offer: ProgramOffer) {
  return `When your friend ${eventPhrase(offer.eventType).one}, you get ${offerReward(offer)}, ${offerDuration(offer, "friend")}${offerCap(offer)}.`;
}

/**
 * The "How it works" steps of the Widget: share the link (or the code),
 * what the friend gets, then what the referrer gets; the primary rules come
 * before the bonus rules on each side.
 */
export function offerSteps(offer: WidgetOffer, sharesLink: boolean) {
  const primaryFirst = (rules: ProgramOffer[]) => [
    ...rules.filter((rule) => rule.purpose === "primary"),
    ...rules.filter((rule) => rule.purpose !== "primary"),
  ];
  return [
    sharesLink
      ? "Share your link with friends."
      : "Share your code with friends.",
    ...primaryFirst(offer.referee).map(refereeStep),
    ...primaryFirst(offer.referrer).map(referrerStep),
  ];
}
