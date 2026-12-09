import { z } from "zod";
import {
  apiKeyResources,
  type ApiKeyPreset,
  type ApiKeyResource,
} from "./referral-values";

/** The actions of each key resource. */
export const apiKeyActions = {
  intake: ["write"],
  participants: ["read", "write"],
  programs: ["read", "write"],
  referrals: ["read", "write", "void"],
  rewards: ["read", "fulfill", "void"],
  webhooks: ["read", "write"],
} as const satisfies Record<ApiKeyResource, readonly string[]>;

export type ApiKeyAction<R extends ApiKeyResource = ApiKeyResource> =
  (typeof apiKeyActions)[R][number];

/** The permission statements of a key: resource to allowed actions. */
export type ApiKeyPermissions = Partial<{
  [R in ApiKeyResource]: ApiKeyAction<R>[];
}>;

/**
 * The key field that names the Projects of a key, inside its Better Auth
 * `permissions` (server-only, so a browser cannot set it). `["*"]` is every
 * Project of the key's environment, also later ones.
 */
export const apiKeyProjectsField = "projects";
export const allProjects = "*";

const readAll: ApiKeyPermissions = {
  participants: ["read"],
  programs: ["read"],
  referrals: ["read"],
  rewards: ["read"],
  webhooks: ["read"],
};

/** The permissions of each preset except `custom`. */
export const apiKeyPresetPermissions: Record<
  Exclude<ApiKeyPreset, "custom">,
  ApiKeyPermissions
> = {
  integration: {
    intake: ["write"],
    participants: ["read", "write"],
    programs: ["read"],
    rewards: ["read", "fulfill"],
    webhooks: ["read", "write"],
  },
  read_only: readAll,
  full_access: Object.fromEntries(
    Object.entries(apiKeyActions).map(([resource, actions]) => [
      resource,
      [...actions],
    ]),
  ),
};

/** Whether `permissions` allow `action` on `resource`. */
export function apiKeyAllows(
  permissions: ApiKeyPermissions,
  resource: ApiKeyResource,
  action: string,
): boolean {
  return (
    (permissions[resource] as readonly string[] | undefined)?.includes(
      action,
    ) ?? false
  );
}

/** Only the known actions of the known resources; empty resources go. */
export function knownApiKeyPermissions(
  record: Partial<Record<string, readonly string[]>>,
): ApiKeyPermissions {
  const permissions: ApiKeyPermissions = {};
  for (const resource of apiKeyResources) {
    const allowed = apiKeyActions[resource] as readonly string[];
    const actions = record[resource]?.filter((action) =>
      allowed.includes(action),
    );
    if (actions && actions.length > 0)
      Object.assign(permissions, { [resource]: actions });
  }
  return permissions;
}

const storedPermissions = z.record(z.string(), z.array(z.string()));

/**
 * The access of a scoped key from its Better Auth `permissions`: the
 * Projects it reaches (absent is every Project of its environment)
 * and its resource permissions. A key without permissions, or without its
 * Project field, has no access.
 */
export function apiKeyAccess(
  stored: unknown,
):
  | { projectIds?: readonly string[]; permissions: ApiKeyPermissions }
  | undefined {
  const parsed = storedPermissions.safeParse(stored ?? undefined);
  if (!parsed.success) return undefined;
  const { [apiKeyProjectsField]: projects, ...rest } = parsed.data;
  if (!projects || projects.length === 0) return undefined;
  const permissions = knownApiKeyPermissions(rest);
  return projects.includes(allProjects)
    ? { permissions }
    : { projectIds: projects, permissions };
}

/** The Better Auth `permissions` of a scoped key. */
export function apiKeyStatements(
  permissions: ApiKeyPermissions,
  projectIds?: readonly string[],
): Record<string, string[]> {
  return {
    ...Object.fromEntries(
      Object.entries(permissions).map(([resource, actions]) => [
        resource,
        [...actions],
      ]),
    ),
    [apiKeyProjectsField]: projectIds ? [...projectIds] : [allProjects],
  };
}
