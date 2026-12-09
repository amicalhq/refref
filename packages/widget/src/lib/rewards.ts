import {
  widgetReferralsResponseSchema,
  widgetRewardsResponseSchema,
  type WidgetActivityQuery,
} from "@refref/api-contracts/v1";
import { sampleActivity } from "@refref/ui/lib/widget-samples";
import { SessionEnded, sendWithToken } from "./request";
import { widgetStore, type WidgetActivity } from "./store";

/**
 * The Rewards tab of the Widget: the referrals and the Rewards of the
 * participant of the Widget JWT in the Program of the token. The token
 * needs the `widget:read` scope. The pages stay in memory for the page
 * session; no Reward data goes to `localStorage`.
 */

/** The first pages are fresh for 60 seconds when the Rewards tab opens. */
const freshMs = 60_000;

/** One page of a list, with the token of the current `init`. */
async function fetchPage<T>(
  list: "referrals" | "rewards",
  cursor: string | null,
  parse: (body: unknown) => T,
) {
  const { session, token, apiUrl } = widgetStore.getState();
  if (!token || !apiUrl) throw new Error("The Widget is not ready.");
  // The token names the Program; a page after the first has a cursor.
  const query = cursor
    ? `?${new URLSearchParams({ cursor } satisfies WidgetActivityQuery)}`
    : "";
  const response = await sendWithToken(session, token, (bearer) =>
    fetch(`${apiUrl}/v1/widget/${list}${query}`, {
      headers: { Authorization: `Bearer ${bearer}` },
    }),
  );
  if (response.status === 401) throw new SessionEnded();
  if (!response.ok) throw new Error(`The ${list} read failed.`);
  return { session, page: parse(await response.json()) };
}

const parseReferrals = (body: unknown) =>
  widgetReferralsResponseSchema.parse(body);
const parseRewards = (body: unknown) => widgetRewardsResponseSchema.parse(body);

/** Keeps a change only when no later `init` replaced the one of the read. */
function update(session: number, change: Partial<WidgetActivity>) {
  if (widgetStore.getState().session !== session) return;
  widgetStore.setState((state) => ({
    activity: { ...state.activity, ...change },
  }));
}

/** The state after a failed read: `ended` for a refused token. */
const failedState = (error: unknown): WidgetActivity["state"] =>
  error instanceof SessionEnded ? "ended" : "error";

/**
 * Loads the first page of both lists. `init` calls it while the token is
 * fresh, so a host page without `getToken` still shows them after the
 * token ends; the Rewards tab reloads them when they are older than 60
 * seconds.
 */
export async function loadActivity() {
  const { session, demo, activity, status, rewardsOnly } =
    widgetStore.getState();
  // Only a Program shown by init has a Rewards tab.
  if (demo || (status !== "enrolled" && !rewardsOnly)) return;
  update(session, {
    state: activity.loadedAt === 0 ? "loading" : activity.state,
  });
  try {
    const [referrals, rewards] = await Promise.all([
      fetchPage("referrals", null, parseReferrals),
      fetchPage("rewards", null, parseRewards),
    ]);
    update(session, {
      state: "ready",
      summary: rewards.page.summary,
      referrals: referrals.page.items,
      referralsCursor: referrals.page.nextCursor,
      rewards: rewards.page.items,
      rewardsCursor: rewards.page.nextCursor,
      loadedAt: Date.now(),
    });
    // The newest Reward may be newer than the one of init.
    const latest = rewards.page.summary?.latestRewardAt ?? null;
    if (widgetStore.getState().session === session)
      widgetStore.setState({ latestRewardAt: latest });
  } catch (error) {
    console.error("Failed to load RefRef rewards:", error);
    update(session, { state: failedState(error) });
  }
}

/** Reloads the first pages when the Rewards tab opens and they are old. */
export function refreshActivity() {
  const { activity } = widgetStore.getState();
  if (activity.state === "loading" || activity.state === "ended") return;
  if (Date.now() - activity.loadedAt > freshMs) void loadActivity();
}

/** Loads the next page of one list and appends it. */
export async function loadMore(list: "referrals" | "rewards") {
  const { activity, session } = widgetStore.getState();
  const cursor =
    list === "referrals" ? activity.referralsCursor : activity.rewardsCursor;
  if (!cursor) return;
  try {
    const page =
      list === "referrals"
        ? (await fetchPage("referrals", cursor, parseReferrals)).page
        : (await fetchPage("rewards", cursor, parseRewards)).page;
    const current = widgetStore.getState().activity;
    // A reload of the first pages replaced the list the page continues.
    if (current.loadedAt !== activity.loadedAt) return;
    update(
      session,
      list === "referrals"
        ? {
            referrals: [
              ...current.referrals,
              ...(page as { items: WidgetActivity["referrals"] }).items,
            ],
            referralsCursor: page.nextCursor,
          }
        : {
            rewards: [
              ...current.rewards,
              ...(page as { items: WidgetActivity["rewards"] }).items,
            ],
            rewardsCursor: page.nextCursor,
          },
    );
  } catch (error) {
    console.error("Failed to load more RefRef rewards:", error);
    // The lists that loaded stay; only a session that ended is shown.
    if (error instanceof SessionEnded) update(session, { state: "ended" });
  }
}

/** The key of the newest Reward that the participant saw. */
const seenKey = (projectId: string, participantId: string) =>
  `refref:rewards-seen:${projectId}:${participantId}`;

/**
 * The newest Reward that the participant saw on this browser, or null. A
 * page without storage gives `latestRewardAt`, so it shows no dot.
 */
export function readSeenRewardAt(
  projectId: string,
  participantId: string,
  latestRewardAt: string | null,
) {
  try {
    return localStorage.getItem(seenKey(projectId, participantId));
  } catch {
    return latestRewardAt;
  }
}

/** Opening the Rewards tab marks the newest Reward as seen. */
export function markRewardsSeen() {
  const { projectId, participantId, latestRewardAt } = widgetStore.getState();
  if (!latestRewardAt) return;
  widgetStore.setState({ seenRewardAt: latestRewardAt });
  if (!projectId) return;
  try {
    localStorage.setItem(seenKey(projectId, participantId), latestRewardAt);
  } catch {
    // No storage: the dot clears for this page only.
  }
}

/** A Reward is newer than the newest one that the participant saw. */
export const hasNewReward = (state: {
  latestRewardAt: string | null;
  seenRewardAt: string | null;
}) =>
  state.latestRewardAt !== null &&
  (state.seenRewardAt === null ||
    new Date(state.latestRewardAt) > new Date(state.seenRewardAt));

/** The example lists of demo mode. */
export const demoActivity: WidgetActivity = {
  ...sampleActivity("list", true),
  state: "ready",
  referralsCursor: null,
  rewardsCursor: null,
  loadedAt: Date.now(),
};
