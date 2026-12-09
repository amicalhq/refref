/**
 * ACME's bonus storage, granted from RefRef custom rewards.
 * In memory, like the rest of ACME. A grant is idempotent on the Reward ID,
 * because RefRef may deliver one event more than once, and a voided Reward
 * is remembered so that a late `reward.earned` cannot grant it again.
 */
type Grant = { userId: string; megabytes: number };
const globalForStorage = globalThis as unknown as {
  storageGrants?: Map<string, Grant>;
  voidedRewards?: Set<string>;
};
const grants = globalForStorage.storageGrants ?? new Map<string, Grant>();
const voided = globalForStorage.voidedRewards ?? new Set<string>();
if (process.env.NODE_ENV !== "production") {
  globalForStorage.storageGrants = grants;
  globalForStorage.voidedRewards = voided;
}

/** Grants `megabytes` to `userId` for `rewardId`, once, unless it was voided. */
export function grantStorage(
  rewardId: string,
  userId: string,
  megabytes: number,
) {
  if (voided.has(rewardId)) return false;
  if (!grants.has(rewardId)) grants.set(rewardId, { userId, megabytes });
  return true;
}

/** A voided Reward is never granted, also by a late `reward.earned`. */
export function markVoided(rewardId: string) {
  voided.add(rewardId);
}

export const isGranted = (rewardId: string) => grants.has(rewardId);

/** Takes back the storage of a Reward. */
export function removeGrant(rewardId: string) {
  grants.delete(rewardId);
}

/** The bonus storage of a user, in MB. */
export function bonusStorage(userId: string) {
  let total = 0;
  for (const grant of grants.values())
    if (grant.userId === userId) total += grant.megabytes;
  return total;
}

export function clearStorageGrants() {
  grants.clear();
  voided.clear();
}
