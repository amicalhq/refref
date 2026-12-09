/** A Better Auth client response: the data, or an error. */
interface AuthResult<Data> {
  data: Data | null;
  error: { message?: string } | null;
}

/** The Better Auth client calls of the bootstrap. */
export interface BootstrapAuthClient {
  getSession: () => Promise<
    AuthResult<{
      user: { id: string; lastActiveOrganizationId?: string | null };
      session: { activeOrganizationId?: string | null };
    }>
  >;
  organization: {
    list: () => Promise<
      AuthResult<{ id: string; slug: string; name: string }[]>
    >;
    setActive: (input: {
      organizationId: string;
    }) => Promise<AuthResult<unknown>>;
  };
}

/** A Workspace of the signed-in user. */
interface WorkspaceMembership {
  id: string;
  slug: string;
  name: string;
}

/**
 * The signed-in user, their Workspaces, and the last-used one (`null`
 * without a Workspace). The URL decides the Workspace of a page; the last-used one only decides where `/` goes.
 */
export interface ActiveWorkspace {
  userId: string;
  workspaceId: string | null;
  workspaces: WorkspaceMembership[];
}

/**
 * The Workspace bootstrap. It runs before a signed-in page and lists the
 * user's Workspaces, so the Workspace route can resolve its ID. It keeps the
 * active Workspace of the session while the user is its member. Else it
 * makes the user's last-used Workspace active, or another membership when
 * the user is no longer a member of that one. Each set-active also stores
 * the last-used Workspace (`packages/auth`). The session and the Workspace
 * list load in parallel. Returns `undefined` for a signed-out user.
 */
export async function bootstrapActiveWorkspace(
  auth: BootstrapAuthClient,
): Promise<ActiveWorkspace | undefined> {
  const [session, organizations] = await Promise.all([
    auth.getSession(),
    auth.organization.list(),
  ]);
  if (session.error) throw new Error(session.error.message);
  if (!session.data) return undefined;
  if (organizations.error) throw new Error(organizations.error.message);
  const { user, session: current } = session.data;
  const memberships = (organizations.data ?? []).map(({ id, slug, name }) => ({
    id,
    slug,
    name,
  }));
  const isMember = (id: string | null | undefined) =>
    memberships.find((organization) => organization.id === id);

  const active = isMember(current.activeOrganizationId);
  if (active)
    return { userId: user.id, workspaceId: active.id, workspaces: memberships };
  const next = isMember(user.lastActiveOrganizationId) ?? memberships[0];
  if (!next)
    return { userId: user.id, workspaceId: null, workspaces: memberships };
  const { error } = await auth.organization.setActive({
    organizationId: next.id,
  });
  if (error) throw new Error(error.message);
  return { userId: user.id, workspaceId: next.id, workspaces: memberships };
}
