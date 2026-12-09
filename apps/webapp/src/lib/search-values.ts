/**
 * The value sets of route search parameters. Route options such as
 * `validateSearch` load with the entry chunk, so these live here and not in
 * the larger data modules of their pages, which then load with the page.
 */

/** The breakdowns of the Analytics page. */
export const breakdowns = [
  { value: "programs", label: "By Program" },
  { value: "referrers", label: "Top referrers" },
] as const;
export type Breakdown = (typeof breakdowns)[number]["value"];

/** The Console status of an Event; `eventStatus` in `event-status.ts`. */
export type EventStatus = "processed" | "pending" | "retrying";

export const eventStatuses: readonly EventStatus[] = [
  "processed",
  "pending",
  "retrying",
];

export const customerSegments = [
  "all",
  "referrers",
  "referred",
  "members",
] as const;
export type CustomerSegment = (typeof customerSegments)[number];
export const customerSorts = ["revenue", "referred", "newest"] as const;
export type CustomerSort = (typeof customerSorts)[number];

/** The search parameters of the Customers list. */
export interface CustomersSearch {
  q?: string;
  segment?: CustomerSegment;
  sort?: CustomerSort;
}
