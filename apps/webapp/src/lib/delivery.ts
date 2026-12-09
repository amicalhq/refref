import type { BenefitKind, FulfillmentMethod } from "@refref/types";

/**
 * A method as the delivery settings of a Program offer it for `kind`, with
 * what it does.
 */
export function methodOption(
  method: FulfillmentMethod,
  kind: BenefitKind,
): { label: string; help: string } {
  switch (method) {
    case "operator":
      return {
        label: "Through your product (webhook)",
        help: "RefRef sends the reward to your webhook, and your product grants it.",
      };
    case "manual":
      return kind === "cash"
        ? {
            label: "Paid by you, recorded by hand",
            help: "You pay the referrer yourself, then mark the reward paid in Rewards.",
          }
        : {
            label: "Record by hand",
            help: "You grant the reward yourself, then mark it granted in Rewards.",
          };
  }
}
