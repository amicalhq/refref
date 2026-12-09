import { setTimeout as sleep } from "node:timers/promises";
import { schema, type DBType } from "@refref/coredb";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import { migratedDatabase } from "../../coredb/test/tenant-world.js";
import {
  apiKeyEnvironment,
  getAuth,
  logEmailSender,
  type Auth,
} from "../src/index.js";
import { readableWorkspaceSlug } from "../src/workspace-slug.js";
import {
  newestEmail,
  openVerificationLink,
  sentEmails,
  testEmailSender,
} from "./mail-stub.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let db: DBType;
let auth: Auth;
let sequence = 0;
const logs: { message: string; meta?: Record<string, unknown> }[] = [];
const log = (message: string, meta?: Record<string, unknown>) =>
  logs.push({ message, meta });
const logger = { info: log, error: log };
const password = "correct-horse-battery-staple";
const coreURL = "https://core.example.test";
const authAppURL = "https://auth.example.test";
const webappURL = "https://app.example.test";

// Each instance acts as one process on the same database.
function createAuth(options: Partial<Parameters<typeof getAuth>[0]> = {}) {
  return getAuth({
    baseURL: "http://localhost:3000",
    linkBaseURL: authAppURL,
    trustedOrigins: [webappURL, authAppURL],
    sendEmail: testEmailSender,
    db,
    schema,
    enabledSocialAuth: [],
    enablePasswordAuth: true,
    logger,
    ...options,
  });
}

beforeAll(async () => {
  process.env.BETTER_AUTH_SECRET ??= "auth-integration-test-secret-0123456789";
  cluster = await startPostgres();
  db = drizzle(await migratedDatabase(cluster, "auth"), { schema });
  auth = createAuth();
}, 60_000);
afterAll(async () => {
  await cluster?.close();
}, 15_000);

// Sends a request through the HTTP handler, as the Console does, so the
// database hooks run inside a real request.
async function post(
  instance: Auth,
  path: string,
  body: unknown,
  origin = "http://localhost:3000",
  headers: Record<string, string> = {},
) {
  const { baseURL } = await instance.$context;
  return instance.handler(
    new Request(`${baseURL}${path}`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json", origin },
      body: JSON.stringify(body),
    }),
  );
}

function nextEmail() {
  sequence += 1;
  return `user${sequence}@example.com`;
}

async function signUp(email = nextEmail(), instance = auth, origin?: string) {
  const name = `User ${sequence}`;
  const response = await post(
    instance,
    "/sign-up/email",
    { email, password, name },
    origin,
  );
  if (!response.ok) throw new Error(`Sign-up failed: ${await response.text()}`);
  const { user } = (await response.json()) as { user: { id: string } };
  const cookie = await verifyEmail(email, instance);
  return { userId: user.id, email, name, headers: new Headers({ cookie }) };
}

async function verifyEmail(email: string, instance = auth) {
  const response = await openVerificationLink(
    instance,
    newestEmail(email).link,
  );
  if (!response.ok)
    throw new Error(`Verification failed: ${await response.text()}`);
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Verification did not set a session cookie.");
  return cookie;
}

const signIn = (email: string, instance = auth) =>
  post(instance, "/sign-in/email", { email, password });

// A `@refref/id` ID: the entity prefix and a 24-character CUID2.
const prefixedId = (prefix: string) => new RegExp(`^${prefix}_[a-z0-9]+$`);

const memberships = (userId: string) =>
  db
    .select({
      workspaceId: schema.workspaceMember.workspaceId,
      role: schema.workspaceMember.role,
    })
    .from(schema.workspaceMember)
    .where(eq(schema.workspaceMember.userId, userId));

// The sign-up hook creates a personal Workspace owned by the new user.
async function ownedWorkspaceId(userId: string) {
  const [membership] = await db
    .select()
    .from(schema.workspaceMember)
    .where(
      and(
        eq(schema.workspaceMember.userId, userId),
        eq(schema.workspaceMember.role, "owner"),
      ),
    );
  if (!membership) throw new Error("Sign-up did not create a Workspace.");
  return membership.workspaceId;
}

describe("Workspace slugs", () => {
  it("accepts a former reserved segment, since no URL uses the slug", async () => {
    const owner = await signUp();
    const created = await auth.api.createOrganization({
      headers: owner.headers,
      body: { name: "Settings", slug: `settings-${sequence}` },
    });
    expect(created.slug).toBe(`settings-${sequence}`);
  });

  it("refuses a slug with other characters", async () => {
    const { headers } = await signUp();
    for (const slug of ["Settings", "a/b"])
      await expect(
        auth.api.createOrganization({ headers, body: { name: "Slug", slug } }),
      ).rejects.toThrow("A Workspace slug uses lowercase letters");
  });

  it("keeps the slug once the Workspace exists, and still renames it", async () => {
    const owner = await signUp();
    const organizationId = await ownedWorkspaceId(owner.userId);
    await expect(
      auth.api.updateOrganization({
        headers: owner.headers,
        body: { organizationId, data: { slug: "another-url" } },
      }),
    ).rejects.toThrow("A Workspace slug does not change after creation.");
    await expect(
      auth.api.updateOrganization({
        headers: owner.headers,
        body: { organizationId, data: { name: "Renamed" } },
      }),
    ).resolves.toMatchObject({ name: "Renamed" });
  });
});

describe("Personal Workspace", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    logs.length = 0;
  });

  it("creates the Workspace and its owner through the Organization API", async () => {
    const createOrganization = vi.spyOn(auth.api, "createOrganization");
    const owner = await signUp();

    const name = `${owner.name}'s Workspace`;
    // The session hook at sign-up finds the membership and creates nothing.
    expect(createOrganization).toHaveBeenCalledExactlyOnceWith({
      body: {
        name,
        // The slug reads as the user's name.
        slug: expect.stringMatching(
          new RegExp(`^${readableWorkspaceSlug(owner.name, "")}[a-z0-9]{4}$`),
        ) as unknown,
        userId: owner.userId,
      },
    });
    const workspaceId = await ownedWorkspaceId(owner.userId);
    const workspace = await db.query.workspace.findFirst({
      where: eq(schema.workspace.id, workspaceId),
    });
    expect(workspace?.name).toBe(name);
    const members = await db
      .select({
        userId: schema.workspaceMember.userId,
        role: schema.workspaceMember.role,
      })
      .from(schema.workspaceMember)
      .where(eq(schema.workspaceMember.workspaceId, workspaceId));
    expect(members).toEqual([{ userId: owner.userId, role: "owner" }]);
    // The sign-up session does not select the new Workspace.
    const session = await auth.api.getSession({ headers: owner.headers });
    expect(session?.session.activeOrganizationId).toBeNull();
  });

  it("gives an invited user a personal Workspace, and the inviting one after acceptance", async () => {
    const owner = await signUp();
    const organizationId = await ownedWorkspaceId(owner.userId);
    const email = nextEmail();
    const invitation = await auth.api.createInvitation({
      body: { email, role: "member", organizationId },
      headers: owner.headers,
    });

    const invitee = await signUp(email);
    const personalId = await ownedWorkspaceId(invitee.userId);
    await auth.api.acceptInvitation({
      body: { invitationId: invitation.id },
      headers: invitee.headers,
    });

    expect(personalId).not.toBe(organizationId);
    const rows = await memberships(invitee.userId);
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        { workspaceId: personalId, role: "owner" },
        { workspaceId: organizationId, role: "member" },
      ]),
    );
    const session = await auth.api.getSession({ headers: invitee.headers });
    expect(session?.session.activeOrganizationId).toBe(organizationId);
  });

  it("gives a user with no membership a new Workspace at the next session creation", async () => {
    const user = await signUp();
    const first = await ownedWorkspaceId(user.userId);
    // The user leaves. The first Workspace and its unique slug stay, so
    // the new Workspace needs a slug that does not repeat.
    await db
      .delete(schema.workspaceMember)
      .where(eq(schema.workspaceMember.userId, user.userId));

    const response = await signIn(user.email);

    expect(response.ok).toBe(true);
    expect(await ownedWorkspaceId(user.userId)).not.toBe(first);
  });

  it("fails the sign-up with a plain 500, and the next session creation repairs the user", async () => {
    const failure = new Error("provisioning failed");
    vi.spyOn(auth.api, "createOrganization").mockRejectedValueOnce(failure);
    const email = nextEmail();
    const body = { email, password, name: "Failed Sign-up" };

    const signUpResponse = await post(auth, "/sign-up/email", body);

    // The hook rethrows the error. Better Auth answers an error that is not
    // an APIError with an empty 500 and no session cookie.
    expect(signUpResponse.status).toBe(500);
    expect(await signUpResponse.text()).toBe("");
    expect(signUpResponse.headers.getSetCookie()).toEqual([]);
    const user = await db.query.user.findFirst({
      where: eq(schema.user.email, email),
    });
    if (!user) throw new Error("Sign-up did not keep the user row.");
    expect(await memberships(user.id)).toEqual([]);
    expect(logs).toContainEqual({
      message: "Failed to create a personal Workspace at sign-up",
      meta: { userId: user.id, error: failure },
    });

    // A second sign-up finds the user. A sign-in asks for the verification
    // and sends the mail again; its link signs in and repairs the user.
    // With required verification, Better Auth answers a sign-up of a known
    // address as a new one, so it does not tell which addresses exist.
    const retry = await post(auth, "/sign-up/email", body);
    expect(retry.status).toBe(200);
    expect(retry.headers.getSetCookie()).toEqual([]);
    expect((await signIn(email)).status).toBe(403);
    await verifyEmail(email);
    expect(await memberships(user.id)).toEqual([
      {
        workspaceId: expect.stringMatching(prefixedId("ws")) as unknown,
        role: "owner",
      },
    ]);
  });

  it("signs the user in when the repair fails", async () => {
    const user = await signUp();
    await db
      .delete(schema.workspaceMember)
      .where(eq(schema.workspaceMember.userId, user.userId));
    vi.spyOn(auth.api, "createOrganization").mockRejectedValueOnce(
      new Error("repair failed"),
    );

    const response = await signIn(user.email);

    expect(response.ok).toBe(true);
    expect(response.headers.get("set-cookie")).toContain(
      "better-auth.session_token=",
    );
    expect(await memberships(user.userId)).toEqual([]);
    expect(logs).toContainEqual({
      message: "Failed to repair the personal Workspace at session creation",
      meta: { userId: user.userId, error: new Error("repair failed") },
    });
  });

  it("repairs a signed-in user without a Workspace when the Console lists the Workspaces", async () => {
    // A failed repair at sign-in leaves a session without a Workspace.
    const user = await signUp();
    await db
      .delete(schema.workspaceMember)
      .where(eq(schema.workspaceMember.userId, user.userId));
    const { baseURL } = await auth.$context;

    const response = await auth.handler(
      new Request(`${baseURL}/organization/list`, { headers: user.headers }),
    );

    expect(response.ok).toBe(true);
    const listed = (await response.json()) as { id: string }[];
    expect(listed).toHaveLength(1);
    expect(await memberships(user.userId)).toEqual([
      { workspaceId: listed[0]?.id, role: "owner" },
    ]);
  });

  it("creates the Workspaces of more concurrent sign-ups than pooled connections", async () => {
    // The test pool has 4 connections. A creation holds one for the lock and
    // needs another for its writes. Without one creation at a time in each
    // process, the sign-ups wait forever.
    const users = await Promise.all(Array.from({ length: 8 }, () => signUp()));
    for (const user of users)
      expect(await memberships(user.userId)).toHaveLength(1);
  }, 10_000);

  it("creates one Workspace when two processes create sessions at once", async () => {
    const other = createAuth();
    const user = await signUp();
    await db
      .delete(schema.workspaceMember)
      .where(eq(schema.workspaceMember.userId, user.userId));
    // Each creation waits first. Without the lock, both sessions pass the
    // membership check before either one writes.
    const creations = [auth, other].map((instance) => {
      const create = instance.api.createOrganization;
      return vi
        .spyOn(instance.api, "createOrganization")
        .mockImplementation(async (input) => {
          await sleep(200);
          return create(input);
        });
    });

    const responses = await Promise.all([
      signIn(user.email, auth),
      signIn(user.email, other),
    ]);

    for (const response of responses) expect(response.ok).toBe(true);
    const calls = creations.reduce(
      (total, spy) => total + spy.mock.calls.length,
      0,
    );
    expect(calls).toBe(1);
    expect(await memberships(user.userId)).toHaveLength(1);
  });
});

describe("getAuth options", () => {
  let configured: Auth;

  beforeAll(() => {
    configured = createAuth({ baseURL: coreURL });
  });

  it("trusts the configured app origins and the base URL, and no other origin", async () => {
    const context = await configured.$context;
    for (const url of [
      `${webappURL}/acme/programs`,
      `${authAppURL}/sign-in`,
      `${coreURL}/api/auth/get-session`,
    ])
      expect(context.isTrustedOrigin(url), url).toBe(true);
    expect(context.isTrustedOrigin("https://other.example.test/")).toBe(false);
  });

  it("sets SameSite=None and Secure on every cookie, also for an http base URL", async () => {
    // Better Auth adds Secure by itself only for an HTTPS base URL.
    const instance = createAuth({ cookieSameSite: "none" });
    const email = nextEmail();
    await post(instance, "/sign-up/email", {
      email,
      password,
      name: "Cross-site",
    });
    const response = await openVerificationLink(
      instance,
      newestEmail(email).link,
    );

    expect(response.ok).toBe(true);
    const cookies = response.headers.getSetCookie();
    expect(cookies.length).toBeGreaterThan(0);
    for (const cookie of cookies) {
      expect(cookie).toMatch(/; SameSite=None(;|$)/);
      expect(cookie).toMatch(/; Secure(;|$)/);
    }
  });

  it("keeps the Better Auth cookie attributes by default", async () => {
    const email = nextEmail();
    await post(auth, "/sign-up/email", {
      email,
      password,
      name: "Default cookies",
    });
    const response = await openVerificationLink(auth, newestEmail(email).link);

    const cookies = response.headers.getSetCookie();
    expect(cookies.length).toBeGreaterThan(0);
    for (const cookie of cookies) {
      expect(cookie).toMatch(/; SameSite=Lax(;|$)/);
      expect(cookie).not.toMatch(/; Secure(;|$)/);
    }
  });

  it("builds the invitation link on the link base URL", async () => {
    const owner = await signUp(nextEmail(), configured, authAppURL);
    const organizationId = await ownedWorkspaceId(owner.userId);

    const invitedEmail = nextEmail();
    const invitation = await configured.api.createInvitation({
      body: { email: invitedEmail, role: "member", organizationId },
      headers: owner.headers,
    });
    // The invitation page fills in the invited email and locks it.
    const inviteLink = `${authAppURL}/accept-invitation/${invitation.id}?email=${encodeURIComponent(invitedEmail)}`;
    expect(sentEmails.at(-1)?.html).toContain(inviteLink);
    expect(sentEmails.at(-1)?.link).toBe(inviteLink);
    // The mail names the Workspace and the expiry that Better Auth sets.
    const [workspace] = await db
      .select({ name: schema.workspace.name })
      .from(schema.workspace)
      .where(eq(schema.workspace.id, organizationId));
    expect(sentEmails.at(-1)?.subject).toBe(
      `Join ${workspace?.name} on RefRef`,
    );
    const lifetime =
      new Date(invitation.expiresAt).getTime() -
      new Date(invitation.createdAt).getTime();
    expect(lifetime).toBe(48 * 60 * 60 * 1000);
    expect(sentEmails.at(-1)?.html).toContain("expires in 48 hours");
  });

  // The link of the last mail to `email` that opens `page` of the auth app.
  const linkTo = (email: string, page: string) => {
    const link = new URL(newestEmail(email).link);
    expect(link.origin + link.pathname).toBe(`${authAppURL}/${page}`);
    return link;
  };

  it("sends a password reset link of the auth app, and its token sets the new password", async () => {
    const user = await signUp(nextEmail(), configured, authAppURL);

    const requested = await post(
      configured,
      "/request-password-reset",
      { email: user.email, redirectTo: `${authAppURL}/reset-password` },
      authAppURL,
    );

    expect(requested.ok).toBe(true);
    const token = linkTo(user.email, "reset-password").searchParams.get(
      "token",
    );
    expect(token).toBeTruthy();
    const newPassword = "another-horse-battery-staple";
    const reset = await post(
      configured,
      "/reset-password",
      { newPassword, token },
      authAppURL,
    );
    expect(reset.ok).toBe(true);
    const signedIn = await post(
      configured,
      "/sign-in/email",
      { email: user.email, password: newPassword },
      authAppURL,
    );
    expect(signedIn.ok).toBe(true);
  });

  it("sends a change-email verification link of the auth app, and its token changes the email", async () => {
    const user = await signUp(nextEmail(), configured, authAppURL);
    const newEmail = nextEmail();

    const requested = await post(
      configured,
      "/change-email",
      { newEmail },
      authAppURL,
      { cookie: user.headers.get("cookie") ?? "" },
    );

    expect(requested.ok).toBe(true);
    // The verification page of the auth app sends the token to core.
    const link = linkTo(newEmail, "verify-email");
    const verified = await openVerificationLink(configured, link.href);
    expect(verified.status).toBe(200);
    expect(await verified.json()).toMatchObject({ status: true });
    const stored = await db.query.user.findFirst({
      where: eq(schema.user.id, user.userId),
    });
    expect(stored).toMatchObject({ email: newEmail, emailVerified: true });
  });

  it("keeps password reset off without password sign-in", async () => {
    const passwordOff = createAuth({
      baseURL: coreURL,
      enablePasswordAuth: false,
    });
    const user = await signUp();
    const mails = sentEmails.length;

    const reset = await post(
      passwordOff,
      "/request-password-reset",
      { email: user.email, redirectTo: `${authAppURL}/reset-password` },
      authAppURL,
    );

    expect(reset.status).toBe(400);
    expect(await reset.json()).toMatchObject({
      code: "RESET_PASSWORD_DISABLED",
    });
    expect(sentEmails).toHaveLength(mails);
  });

  it("sends a failed social sign-in to the callback page of the auth app", async () => {
    const response = await configured.handler(
      new Request(
        `${coreURL}/api/auth/callback/google?state=unknown-state&code=x`,
      ),
    );

    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe(`${authAppURL}/callback`);
    expect(location.searchParams.get("error")).toBeTruthy();
  });
});

describe("Workspace deletion", () => {
  it("rejects deleteOrganization and keeps the members and the active Workspace", async () => {
    const owner = await signUp();
    const organizationId = await ownedWorkspaceId(owner.userId);
    const member = await signUp();
    await auth.api.addMember({
      body: { userId: member.userId, organizationId, role: "member" },
    });
    await auth.api.setActiveOrganization({
      body: { organizationId },
      headers: owner.headers,
    });

    await expect(
      auth.api.deleteOrganization({
        body: { organizationId },
        headers: owner.headers,
      }),
    ).rejects.toMatchObject({
      body: { code: "ORGANIZATION_DELETION_DISABLED" },
    });

    const members = await db
      .select({ userId: schema.workspaceMember.userId })
      .from(schema.workspaceMember)
      .where(eq(schema.workspaceMember.workspaceId, organizationId));
    expect(members.map((row) => row.userId).sort()).toEqual(
      [owner.userId, member.userId].sort(),
    );
    const session = await auth.api.getSession({ headers: owner.headers });
    expect(session?.session.activeOrganizationId).toBe(organizationId);
  });
});

describe("Last-used Workspace", () => {
  const lastUsed = async (headers: Headers) =>
    (await auth.api.getSession({ headers }))?.user.lastActiveOrganizationId;
  const setActive = (headers: Headers, organizationId: string | null) =>
    post(auth, "/organization/set-active", { organizationId }, undefined, {
      cookie: headers.get("cookie") ?? "",
    });

  it("records each switch in the session user, also for a new session", async () => {
    const user = await signUp();
    const personalId = await ownedWorkspaceId(user.userId);
    const other = await signUp();
    const otherId = await ownedWorkspaceId(other.userId);
    await auth.api.addMember({
      body: { userId: user.userId, organizationId: otherId, role: "member" },
    });
    // Sign-up makes no Workspace active.
    expect(await lastUsed(user.headers)).toBeNull();

    expect((await setActive(user.headers, otherId)).status).toBe(200);
    expect(await lastUsed(user.headers)).toBe(otherId);
    expect((await setActive(user.headers, personalId)).status).toBe(200);
    expect(await lastUsed(user.headers)).toBe(personalId);

    // The field is on the user: a new session has no active Workspace
    // and carries the last-used one.
    const signedIn = await signIn(user.email);
    const cookie = signedIn.headers.get("set-cookie")?.split(";")[0] ?? "";
    const session = await auth.api.getSession({
      headers: new Headers({ cookie }),
    });
    expect(session?.session.activeOrganizationId).toBeNull();
    expect(session?.user.lastActiveOrganizationId).toBe(personalId);
  });

  it("records the inviting Workspace when an invitation is accepted", async () => {
    const owner = await signUp();
    const organizationId = await ownedWorkspaceId(owner.userId);
    const invitee = await signUp();
    const invitation = await auth.api.createInvitation({
      body: { email: invitee.email, role: "member", organizationId },
      headers: owner.headers,
    });

    await auth.api.acceptInvitation({
      body: { invitationId: invitation.id },
      headers: invitee.headers,
    });

    expect(await lastUsed(invitee.headers)).toBe(organizationId);
  });

  it("records a Workspace that the user creates with a session", async () => {
    const user = await signUp();

    const response = await post(
      auth,
      "/organization/create",
      {
        name: "Second",
        slug: `second-${user.userId.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      },
      undefined,
      { cookie: user.headers.get("cookie") ?? "" },
    );

    expect(response.status).toBe(200);
    const { id } = (await response.json()) as { id: string };
    expect(await lastUsed(user.headers)).toBe(id);
  });

  it("keeps the last-used Workspace after a refused switch or a cleared active Workspace", async () => {
    const user = await signUp();
    const personalId = await ownedWorkspaceId(user.userId);
    const outsider = await signUp();
    const foreignId = await ownedWorkspaceId(outsider.userId);
    await setActive(user.headers, personalId);

    expect((await setActive(user.headers, foreignId)).status).toBe(403);
    expect(await lastUsed(user.headers)).toBe(personalId);
    await setActive(user.headers, personalId);
    expect((await setActive(user.headers, null)).status).toBe(200);
    const session = await auth.api.getSession({ headers: user.headers });
    expect(session?.session.activeOrganizationId).toBeNull();
    expect(session?.user.lastActiveOrganizationId).toBe(personalId);
  });

  it("refuses the field from the client at sign-up and in update-user", async () => {
    const user = await signUp();
    const organizationId = await ownedWorkspaceId(user.userId);

    const signUpResponse = await post(auth, "/sign-up/email", {
      email: nextEmail(),
      password,
      name: "Chooses a field",
      lastActiveOrganizationId: organizationId,
    });
    const update = await post(
      auth,
      "/update-user",
      { lastActiveOrganizationId: organizationId },
      undefined,
      { cookie: user.headers.get("cookie") ?? "" },
    );

    for (const response of [signUpResponse, update]) {
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        code: "FIELD_NOT_ALLOWED",
      });
    }
    expect(await lastUsed(user.headers)).toBeNull();
  });
});

describe("Workspace-owned API keys", () => {
  it("lets the owner create, list, verify, and revoke a Workspace key", async () => {
    const owner = await signUp();
    const organizationId = await ownedWorkspaceId(owner.userId);

    const created = await auth.api.createApiKey({
      body: { organizationId, name: "ci", configId: "live" },
      headers: owner.headers,
    });
    expect(created.referenceId).toBe(organizationId);

    const verified = await auth.api.verifyApiKey({
      body: { key: created.key },
    });
    expect(verified.valid).toBe(true);
    expect(verified.key?.referenceId).toBe(organizationId);

    const listed = await auth.api.listApiKeys({
      query: { organizationId },
      headers: owner.headers,
    });
    expect(listed.apiKeys.map((key) => key.id)).toEqual([created.id]);

    await auth.api.deleteApiKey({
      body: { keyId: created.id, configId: created.configId },
      headers: owner.headers,
    });
    const revoked = await auth.api.verifyApiKey({
      body: { key: created.key },
    });
    expect(revoked.valid).toBe(false);
  });

  it("verifies one key more than 10 times without a per-key rate limit", async () => {
    const owner = await signUp();
    const organizationId = await ownedWorkspaceId(owner.userId);
    const created = await auth.api.createApiKey({
      body: { organizationId, name: "busy", configId: "sandbox" },
      headers: owner.headers,
    });

    // Better Auth's default per-key limit allows 10 requests a day.
    for (let request = 1; request <= 12; request += 1) {
      const verified = await auth.api.verifyApiKey({
        body: { key: created.key },
      });
      expect(verified, `request ${request}`).toMatchObject({ valid: true });
    }
  });

  it("allows admins and rejects members and non-members", async () => {
    const owner = await signUp();
    const organizationId = await ownedWorkspaceId(owner.userId);
    const admin = await signUp();
    const member = await signUp();
    const outsider = await signUp();
    await auth.api.addMember({
      body: { userId: admin.userId, organizationId, role: "admin" },
    });
    await auth.api.addMember({
      body: { userId: member.userId, organizationId, role: "member" },
    });

    const adminKey = await auth.api.createApiKey({
      body: { organizationId, name: "admin", configId: "live" },
      headers: admin.headers,
    });
    expect(adminKey.referenceId).toBe(organizationId);

    for (const caller of [member, outsider]) {
      await expect(
        auth.api.createApiKey({
          body: { organizationId, name: "denied", configId: "live" },
          headers: caller.headers,
        }),
      ).rejects.toMatchObject({ statusCode: 403 });
      await expect(
        auth.api.listApiKeys({
          query: { organizationId },
          headers: caller.headers,
        }),
      ).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("binds each key to the environment it was created for", async () => {
    const owner = await signUp();
    const organizationId = await ownedWorkspaceId(owner.userId);
    for (const environment of ["sandbox", "live"] as const) {
      const created = await auth.api.createApiKey({
        body: { organizationId, name: environment, configId: environment },
        headers: owner.headers,
      });
      expect(created.key.startsWith(`refref_${environment}_`)).toBe(true);
      const verified = await auth.api.verifyApiKey({
        body: { key: created.key },
      });
      expect(verified).toMatchObject({
        valid: true,
        key: { configId: environment },
      });
      expect(apiKeyEnvironment(verified.key?.configId)).toBe(environment);
    }
  });

  it("refuses a key without an environment and writes nothing", async () => {
    const owner = await signUp();
    const organizationId = await ownedWorkspaceId(owner.userId);
    for (const configId of [undefined, "default", "test", "production"])
      await expect(
        auth.api.createApiKey({
          body: { organizationId, name: "no-environment", configId },
          headers: owner.headers,
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
    // A request without a body is refused too, before any Better Auth check.
    const empty = await auth.handler(
      new Request("http://localhost:3000/api/auth/api-key/create", {
        method: "POST",
        headers: { cookie: owner.headers.get("cookie") ?? "" },
      }),
    );
    expect(empty.status).toBe(400);
    expect(
      await db
        .select()
        .from(schema.apikey)
        .where(eq(schema.apikey.referenceId, organizationId)),
    ).toEqual([]);
  });

  it("keeps a key's environment when the key is updated", async () => {
    const owner = await signUp();
    const organizationId = await ownedWorkspaceId(owner.userId);
    const created = await auth.api.createApiKey({
      body: { organizationId, name: "sandbox", configId: "sandbox" },
      headers: owner.headers,
    });
    // Another environment's configuration does not find the key.
    await expect(
      auth.api.updateApiKey({
        body: { keyId: created.id, configId: "live", name: "renamed" },
        headers: owner.headers,
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
    await auth.api.updateApiKey({
      body: { keyId: created.id, configId: "sandbox", name: "renamed" },
      headers: owner.headers,
    });
    const [stored] = await db
      .select()
      .from(schema.apikey)
      .where(eq(schema.apikey.id, created.id));
    expect(stored).toMatchObject({ name: "renamed", configId: "sandbox" });
  });
});

describe("Prefixed Better Auth IDs", () => {
  const prefixes = {
    user: "usr",
    session: "ses",
    account: "acc",
    verification: "vrf",
    rateLimit: "rlm",
    organization: "ws",
    member: "wm",
    invitation: "ivt",
    apikey: "aki",
  };

  it("maps every Better Auth model to an @refref/id prefix", async () => {
    const context = await auth.$context;

    // A new plugin model fails here until it gets a prefix.
    expect(Object.keys(context.tables).sort()).toEqual(
      Object.keys(prefixes).sort(),
    );
    for (const [model, prefix] of Object.entries(prefixes)) {
      expect(context.generateId({ model }), model).toMatch(prefixedId(prefix));
    }
    expect(() => context.generateId({ model: "unknown" })).toThrow(
      "No @refref/id entity type for Better Auth model unknown",
    );
  });

  it("stores prefixed user, session, and account IDs at sign-up", async () => {
    const owner = await signUp();

    expect(owner.userId).toMatch(prefixedId("usr"));
    const sessions = await db
      .select({ id: schema.session.id })
      .from(schema.session)
      .where(eq(schema.session.userId, owner.userId));
    expect(sessions).toEqual([
      { id: expect.stringMatching(prefixedId("ses")) as unknown },
    ]);
    const accounts = await db
      .select({ id: schema.account.id })
      .from(schema.account)
      .where(eq(schema.account.userId, owner.userId));
    expect(accounts).toEqual([
      { id: expect.stringMatching(prefixedId("acc")) as unknown },
    ]);
  });

  it("stores prefixed Workspace and member IDs", async () => {
    const owner = await signUp();
    const member = await signUp();
    const defaultWorkspaceId = await ownedWorkspaceId(owner.userId);
    const created = await auth.api.createOrganization({
      body: { name: "Second", slug: `second-${sequence}` },
      headers: owner.headers,
    });
    await auth.api.addMember({
      body: {
        userId: member.userId,
        organizationId: defaultWorkspaceId,
        role: "member",
      },
    });

    expect(defaultWorkspaceId).toMatch(prefixedId("ws"));
    expect(created.id).toMatch(prefixedId("ws"));
    // Each user owns a default Workspace. The owner also owns `created`,
    // and the member was added to the owner's default Workspace.
    const members = await db
      .select({ id: schema.workspaceMember.id })
      .from(schema.workspaceMember)
      .where(
        inArray(schema.workspaceMember.userId, [owner.userId, member.userId]),
      );
    expect(members).toHaveLength(4);
    for (const row of members) expect(row.id).toMatch(prefixedId("wm"));
  });

  it("stores a prefixed invitation ID that only a verified user can accept", async () => {
    const owner = await signUp();
    const organizationId = await ownedWorkspaceId(owner.userId);
    const invitee = await signUp();
    const invitation = await auth.api.createInvitation({
      body: { email: invitee.email, role: "member", organizationId },
      headers: owner.headers,
    });
    expect(invitation.id).toMatch(prefixedId("ivt"));

    // A session of a user whose email is not verified.
    await db
      .update(schema.user)
      .set({ emailVerified: false })
      .where(eq(schema.user.id, invitee.userId));
    await expect(
      auth.api.acceptInvitation({
        body: { invitationId: invitation.id },
        headers: invitee.headers,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });
    await db
      .update(schema.user)
      .set({ emailVerified: true })
      .where(eq(schema.user.id, invitee.userId));
    const accepted = await auth.api.acceptInvitation({
      body: { invitationId: invitation.id },
      headers: invitee.headers,
    });
    expect(accepted.member).toMatchObject({
      id: expect.stringMatching(prefixedId("wm")) as unknown,
      organizationId,
      userId: invitee.userId,
    });
  });

  it("stores prefixed verification and API key IDs", async () => {
    const owner = await signUp();
    const organizationId = await ownedWorkspaceId(owner.userId);
    const context = await auth.$context;

    const verification = await context.internalAdapter.createVerificationValue({
      identifier: `test-${sequence}`,
      value: "value",
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(verification.id).toMatch(prefixedId("vrf"));
    const apiKey = await auth.api.createApiKey({
      body: { organizationId, name: "ids", configId: "live" },
      headers: owner.headers,
    });
    expect(apiKey.id).toMatch(prefixedId("aki"));
  });
});

describe("Email verification", () => {
  it("signs a password user in only after the link of the verification mail", async () => {
    const email = nextEmail();
    const signup = await post(auth, "/sign-up/email", {
      email,
      password,
      name: "Verifies",
      callbackURL: `${webappURL}/next`,
    });
    expect(signup.status).toBe(200);
    expect(signup.headers.getSetCookie()).toEqual([]);
    const link = new URL(newestEmail(email).link);
    expect(link.origin + link.pathname).toBe(`${authAppURL}/verify-email`);
    expect(link.searchParams.get("callbackURL")).toBe(`${webappURL}/next`);

    const refused = await signIn(email);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: "EMAIL_NOT_VERIFIED" });

    const cookie = await verifyEmail(email);
    const session = await auth.api.getSession({
      headers: new Headers({ cookie }),
    });
    expect(session?.user).toMatchObject({ email, emailVerified: true });
    expect((await signIn(email)).status).toBe(200);
  });

  it("verifies an email through the link that the default sender logs", async () => {
    const instance = createAuth({ sendEmail: logEmailSender(logger) });
    const email = nextEmail();

    await post(instance, "/sign-up/email", { email, password, name: "Logs" });

    const logged = logs.find(({ meta }) => meta?.to === email)?.meta;
    expect(logged).toMatchObject({
      subject: "Confirm your email address for RefRef",
    });
    const link = logged?.link;
    if (typeof link !== "string") throw new Error("The log has no link.");
    const url = new URL(link);
    expect(url.origin + url.pathname).toBe(`${authAppURL}/verify-email`);
    expect((await openVerificationLink(instance, link)).ok).toBe(true);
    const stored = await db.query.user.findFirst({
      where: eq(schema.user.email, email),
    });
    expect(stored).toMatchObject({ emailVerified: true });
  });
});
