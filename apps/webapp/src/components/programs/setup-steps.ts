import type { ProgramKind } from "@refref/types";

/**
 * The steps of the new-Program setup. A module of its own: the route reads
 * it to validate the URL, and the route config is in the first load, so it
 * must not pull in the setup itself.
 */
export const setupSteps = ["basics", "rewards", "widget", "review"] as const;
export type SetupStep = (typeof setupSteps)[number];

/** The steps of a kind: a loyalty Program has no Widget. */
export const stepsOf = (kind: ProgramKind) =>
  setupSteps.filter((step) => kind === "referral" || step !== "widget");
