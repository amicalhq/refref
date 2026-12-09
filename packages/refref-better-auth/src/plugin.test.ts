import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import {
  admin,
  anonymous,
  emailOTP,
  magicLink,
  organization,
} from "better-auth/plugins";
import { afterEach, describe, expect, it, vi } from "vitest";
import { refrefAnalytics } from "./plugin";
import type { RefRefPluginOptions } from "./types";

type Body = Record<string, unknown>;
type Call = { path: string; body: Body };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
const at = "2026-10-07T10:00:00.000Z";
/** The success response of RefRef for a call. */
function accept({ path, body }: Call) {
  if (path === "/v1/track/events")
    return json({
      success: true,
      eventId: "evt_1",
      participantId: "prt_1",
      ...(body.identify ? { identified: true } : {}),
    });
  const reference = body.reference as { key: string } | undefined;
  const resolved = reference && {
    key: reference.key,
    expiresAt: at,
    resolvedAt: body.handle ? null : at,
  };
  if (!body.handle)
    return json({ success: true, reference: resolved, participantId: "prt_1" });
  return json({
    success: true,
    identificationId: "idn_1",
    handle: body.handle,
    identifiedAt: at,
    ...(resolved ? { reference: resolved } : { participantId: "prt_1" }),
  });
}
const github: Record<string, unknown> = {
  "/login/oauth/access_token": { access_token: "gh", token_type: "bearer" },
  "/user": { id: 42, login: "grace", name: "Grace", email: "grace@ex.com" },
  "/user/emails": [{ email: "grace@ex.com", primary: true, verified: true }],
};
/** A fake RefRef API at https://refref.test, and a fake GitHub. */
function stubFetch(respond: (call: Call) => Response = accept) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.hostname.endsWith("github.com"))
        return Promise.resolve(json(github[url.pathname]));
      const call = {
        path: url.pathname,
        body: JSON.parse(init?.body as string) as Body,
      };
      calls.push(call);
      return Promise.resolve(respond(call));
    }),
  );
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

const participantOf = (id: string) => ({
  kind: "individual" as const,
  externalId: id,
});
function setup(
  options: Partial<RefRefPluginOptions> = {},
  config: {
    verifyEmail?: boolean;
    reuseCodes?: boolean;
    baseURL?: string;
  } = {},
) {
  const links: string[] = [];
  const codes: string[] = [];
  const verifications: string[] = [];
  const resets: string[] = [];
  const plugin = refrefAnalytics({
    apiKey: "key",
    apiUrl: "https://refref.test/",
    projectId: "prj_1",
    resolveSignup: ({ user }) =>
      Promise.resolve({
        participant: participantOf(user.id),
        actor: participantOf(user.id),
      }),
    ...options,
  });
  const auth = betterAuth({
    baseURL: config.baseURL ?? "http://localhost:3000",
    secret: "refref-better-auth-test-secret-0123456789",
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
      organization: [],
      member: [],
      invitation: [],
    }),
    emailAndPassword: {
      enabled: true,
      sendResetPassword: ({ token }) => {
        resets.push(token);
        return Promise.resolve();
      },
    },
    emailVerification: {
      sendOnSignUp: config.verifyEmail ?? false,
      sendVerificationEmail: ({ token }) => {
        verifications.push(token);
        return Promise.resolve();
      },
    },
    socialProviders: { github: { clientId: "client", clientSecret: "secret" } },
    plugins: [
      magicLink({
        sendMagicLink: ({ token }) => {
          links.push(token);
          return Promise.resolve();
        },
      }),
      emailOTP({
        sendVerificationOTP: ({ otp }) => {
          codes.push(otp);
          return Promise.resolve();
        },
        ...(config.reuseCodes && { resendStrategy: "reuse" as const }),
      }),
      organization(),
      admin(),
      anonymous(),
      plugin,
    ],
  });
  return { auth, links, codes, verifications, resets };
}
/** The request headers of a browser: its RefRef handle and other cookies. */
const browser = (handle?: string, cookies: string[] = []) =>
  new Headers({
    cookie: [...cookies, ...(handle ? [`refref_handle=${handle}`] : [])].join(
      "; ",
    ),
  });
/** The cookies that a response sets, as request cookies. */
const sessionCookies = (headers: Headers) =>
  headers.getSetCookie().map((cookie) => cookie.split(";")[0] ?? "");
const signUp = (auth: ReturnType<typeof setup>["auth"], headers: Headers) =>
  auth.api.signUpEmail({
    body: {
      email: "ada@example.com",
      password: "correct-horse-battery",
      name: "Ada",
    },
    headers,
    returnHeaders: true,
  });

describe("configuration", () => {
  it("requires the API URL and a participant resolver", () => {
    const valid = {
      apiKey: "key",
      apiUrl: "https://refref.test",
      projectId: "prj_1",
      resolveSignup: vi.fn(),
    };
    expect(() =>
      refrefAnalytics({ ...valid, resolveSignup: undefined! }),
    ).toThrow("participant resolver");
    expect(() => refrefAnalytics({ ...valid, apiUrl: "" })).toThrow("apiUrl");
    expect(refrefAnalytics(valid).id).toBe("refref-analytics");
  });
});

describe("account-created milestone", () => {
  it("sends one signup that identifies the browser's handle at email sign-up", async () => {
    const calls = stubFetch();
    const { auth } = setup();
    const { response } = await signUp(auth, browser("hdl_browser"));
    expect(calls).toEqual([
      {
        path: "/v1/track/events",
        body: {
          type: "signup",
          projectId: "prj_1",
          participant: participantOf(response.user.id),
          actor: participantOf(response.user.id),
          occurredAt: response.user.createdAt.toISOString(),
          identify: { handle: "hdl_browser" },
        },
      },
    ]);
  });

  it.each([
    ["no handle cookie", undefined],
    ["a value that is not a handle ID", "hdl browser;"],
    ["an oversized value", "x".repeat(600)],
  ])("sends the signup without identify for %s", async (_label, handle) => {
    const calls = stubFetch();
    const { auth } = setup();
    await signUp(auth, browser(handle));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).not.toHaveProperty("identify");
  });

  it("identifies at a social sign-up, and a later sign-in identifies nothing", async () => {
    const calls = stubFetch();
    const { auth } = setup();
    const signIn = async () => {
      const started = await auth.api.signInSocial({
        body: { provider: "github", callbackURL: "/home" },
        headers: browser("hdl_social"),
        returnHeaders: true,
      });
      const state = new URL(started.response.url ?? "").searchParams.get(
        "state",
      );
      const callback = await auth.handler(
        new Request(
          `http://localhost:3000/api/auth/callback/github?code=code&state=${state}`,
          {
            headers: browser("hdl_social", sessionCookies(started.headers)),
          },
        ),
      );
      expect(callback.status).toBe(302);
    };
    await signIn();
    await signIn();
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toMatchObject({
      type: "signup",
      identify: { handle: "hdl_social" },
    });
  });

  it("does not identify the handle of a signed-in admin who creates an account", async () => {
    const calls = stubFetch();
    const { auth } = setup();
    const { headers } = await signUp(auth, browser());
    const adminCookies = sessionCookies(headers);
    const [adminUser] = await (await auth.$context).internalAdapter.listUsers();
    await (
      await auth.$context
    ).internalAdapter.updateUser(adminUser!.id, {
      role: "admin",
    });
    await auth.api.createUser({
      body: {
        email: "bob@example.com",
        password: "correct-horse-battery",
        name: "Bob",
      },
      headers: browser("hdl_admin", adminCookies),
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body).toMatchObject({ type: "signup" });
    expect(calls[1]?.body).not.toHaveProperty("identify");
  });
});

describe("anonymous users", () => {
  it("identifies nothing for an anonymous user, and identifies the handle when it creates a real account", async () => {
    const calls = stubFetch();
    const { auth } = setup();
    const anonymousUser = await auth.api.signInAnonymous({
      headers: browser("hdl_anonymous"),
      returnHeaders: true,
    });
    expect(calls).toEqual([]);
    const { response } = await signUp(
      auth,
      browser("hdl_anonymous", sessionCookies(anonymousUser.headers)),
    );
    expect(calls).toEqual([
      {
        path: "/v1/track/events",
        body: expect.objectContaining({
          type: "signup",
          participant: participantOf(response.user.id),
          identify: { handle: "hdl_anonymous" },
        }) as unknown,
      },
    ]);
  });

  it("sends no signup for an anonymous user in email-verified mode", async () => {
    const calls = stubFetch();
    const { auth } = setup({ milestone: "email-verified" });
    await auth.api.signInAnonymous({ headers: browser("hdl_anonymous") });
    expect(calls).toEqual([]);
  });
});

/** The reference key of the creating browser, from the creation call. */
const creatorKey = (call: Call | undefined) =>
  (call?.body.reference as { key: string } | undefined)?.key;

describe("email-verified milestone", () => {
  it("identifies the creating browser to the creator's verification and sends the signup when it happens", async () => {
    const calls = stubFetch();
    const { auth, verifications } = setup(
      { milestone: "email-verified" },
      { verifyEmail: true },
    );
    const { response } = await signUp(auth, browser("hdl_verify"));
    const participant = participantOf(response.user.id);
    const key = creatorKey(calls[0]);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(calls).toEqual([
      {
        path: "/v1/identify",
        body: {
          projectId: "prj_1",
          handle: "hdl_verify",
          reference: { key, expiresAt: expect.any(String) as unknown },
        },
      },
    ]);
    // The verification link opens on another device.
    await auth.api.verifyEmail({
      query: { token: verifications[0] ?? "" },
      headers: browser("hdl_phone"),
    });
    expect(calls.slice(1)).toEqual([
      {
        path: "/v1/identify",
        body: { projectId: "prj_1", reference: { key }, participant },
      },
      {
        path: "/v1/track/events",
        body: {
          type: "signup",
          projectId: "prj_1",
          participant,
          actor: participant,
          occurredAt: response.user.createdAt.toISOString(),
        },
      },
    ]);
    // Another update of the user is no signup.
    await (
      await auth.$context
    ).internalAdapter.updateUser(response.user.id, {
      name: "Ada L.",
    });
    expect(calls).toHaveLength(3);
  });

  it("resolves the creating browser at the creator's email code verification", async () => {
    const calls = stubFetch();
    const { auth, codes } = setup({ milestone: "email-verified" });
    await signUp(auth, browser("hdl_verify"));
    await auth.api.sendVerificationOTP({
      body: { email: "ada@example.com", type: "email-verification" },
    });
    await auth.api.verifyEmailOTP({
      body: { email: "ada@example.com", otp: codes[0] ?? "" },
    });
    expect(calls.map(({ path }) => path)).toEqual([
      "/v1/identify",
      "/v1/identify",
      "/v1/track/events",
    ]);
    expect(calls[1]?.body.reference).toEqual({ key: creatorKey(calls[0]) });
  });

  it("never gives the creating browser to an owner of the email who takes the account over with a magic link", async () => {
    const calls = stubFetch();
    const { auth, links } = setup(
      { milestone: "email-verified" },
      { verifyEmail: true },
    );
    // Another person registers the owner's email in its own browser.
    await signUp(auth, browser("hdl_creator"));
    const key = creatorKey(calls[0]);
    // The owner signs in with a magic link; Better Auth revokes the
    // creator's password and sessions and verifies the email.
    await auth.api.signInMagicLink({
      body: { email: "ada@example.com" },
      headers: browser("hdl_owner"),
    });
    const verified = await auth.api.magicLinkVerify({
      query: { token: links[0] ?? "" },
      headers: browser("hdl_owner"),
    });
    expect(calls.slice(1)).toEqual([
      {
        path: "/v1/track/events",
        body: expect.objectContaining({
          type: "signup",
          participant: participantOf(verified.user.id),
          identify: { handle: "hdl_owner" },
        }) as unknown,
      },
    ]);
    expect(calls.filter((call) => creatorKey(call) === key)).toHaveLength(1);
  });

  it("does not resolve the creating browser when the email is verified after a password reset", async () => {
    const calls = stubFetch();
    const { auth, resets, verifications } = setup(
      { milestone: "email-verified" },
      { verifyEmail: true },
    );
    await signUp(auth, browser("hdl_creator"));
    const key = creatorKey(calls[0]);
    // The owner of the email resets the password, then verifies the email.
    await auth.api.requestPasswordReset({
      body: { email: "ada@example.com" },
    });
    await auth.api.resetPassword({
      body: { newPassword: "owner-horse-battery", token: resets[0] ?? "" },
    });
    await auth.api.verifyEmail({
      query: { token: verifications[0] ?? "" },
      headers: browser("hdl_owner"),
    });
    expect(calls.map(({ path }) => path)).toEqual([
      "/v1/identify",
      "/v1/identify",
      "/v1/track/events",
    ]);
    // The resolve names a key that no browser was identified to.
    expect(creatorKey(calls[1])).not.toBe(key);
    expect(calls[2]?.body).not.toHaveProperty("identify");
  });

  it("sends one signup when the account is verified at creation", async () => {
    const calls = stubFetch();
    const { auth, codes } = setup({ milestone: "email-verified" });
    await auth.api.sendVerificationOTP({
      body: { email: "ada@example.com", type: "sign-in" },
      headers: browser("hdl_otp"),
    });
    await auth.api.signInEmailOTP({
      body: { email: "ada@example.com", otp: codes[0] ?? "" },
      headers: browser("hdl_otp"),
    });
    expect(calls.map(({ path }) => path)).toEqual([
      "/v1/identify",
      "/v1/identify",
      "/v1/track/events",
    ]);
    expect(calls[2]?.body).toMatchObject({ identify: { handle: "hdl_otp" } });
  });
});

describe("magic link and email code", () => {
  it("identifies the starting browser to the reference of the link, and resolves it when another device creates the account", async () => {
    const calls = stubFetch();
    const { auth, links } = setup();
    await auth.api.signInMagicLink({
      body: { email: "ada@example.com" },
      headers: browser("hdl_laptop"),
    });
    expect(calls).toHaveLength(1);
    const key = (calls[0]?.body.reference as { key: string }).key;
    expect(calls[0]?.body).toEqual({
      projectId: "prj_1",
      handle: "hdl_laptop",
      reference: { key },
    });
    // The key is a digest: it does not show the token.
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toContain(links[0]);

    const verified = await auth.api.magicLinkVerify({
      query: { token: links[0] ?? "" },
      headers: browser("hdl_phone"),
    });
    const participant = participantOf(verified.user.id);
    expect(calls.slice(1)).toEqual([
      {
        path: "/v1/identify",
        body: { projectId: "prj_1", reference: { key }, participant },
      },
      {
        path: "/v1/track/events",
        body: expect.objectContaining({
          type: "signup",
          participant,
          identify: { handle: "hdl_phone" },
        }) as unknown,
      },
    ]);
  });

  it("resolves the reference and identifies the same handle when the starting browser completes", async () => {
    const calls = stubFetch();
    const { auth, links } = setup();
    await auth.api.signInMagicLink({
      body: { email: "ada@example.com" },
      headers: browser("hdl_laptop"),
    });
    await auth.api.magicLinkVerify({
      query: { token: links[0] ?? "" },
      headers: browser("hdl_laptop"),
    });
    expect(calls.map(({ path }) => path)).toEqual([
      "/v1/identify",
      "/v1/identify",
      "/v1/track/events",
    ]);
    expect(calls[1]?.body.reference).toEqual(calls[0]?.body.reference);
    expect(calls[2]?.body).toMatchObject({
      identify: { handle: "hdl_laptop" },
    });
  });

  it("gives each link its own key", async () => {
    const calls = stubFetch();
    const { auth } = setup();
    for (const handle of ["hdl_one", "hdl_two"])
      await auth.api.signInMagicLink({
        body: { email: "ada@example.com" },
        headers: browser(handle),
      });
    expect(calls[0]?.body.reference).not.toEqual(calls[1]?.body.reference);
  });

  it("keeps the key of a code after a wrong attempt", async () => {
    const calls = stubFetch();
    const { auth, codes } = setup();
    await auth.api.sendVerificationOTP({
      body: { email: "ada@example.com", type: "sign-in" },
      headers: browser("hdl_otp"),
    });
    const wrong = codes[0] === "000000" ? "111111" : "000000";
    await expect(
      auth.api.signInEmailOTP({
        body: { email: "ada@example.com", otp: wrong },
        headers: browser(),
      }),
    ).rejects.toThrow();
    await auth.api.signInEmailOTP({
      body: { email: "ada@example.com", otp: codes[0] ?? "" },
      headers: browser(),
    });
    expect(calls.map(({ path }) => path)).toEqual([
      "/v1/identify",
      "/v1/identify",
      "/v1/track/events",
    ]);
    expect(calls[1]?.body.reference).toEqual(calls[0]?.body.reference);
  });

  it("makes no reference for an email code that Better Auth gives again to another browser", async () => {
    const calls = stubFetch();
    const { auth, codes } = setup({}, { reuseCodes: true });
    const send = (handle: string) =>
      auth.api.sendVerificationOTP({
        body: { email: "ada@example.com", type: "sign-in" },
        headers: browser(handle),
      });
    // Another browser asks for a code first; the owner gets the same code.
    await send("hdl_other");
    await send("hdl_owner");
    expect(codes[1]).toBe(codes[0]);
    await auth.api.signInEmailOTP({
      body: { email: "ada@example.com", otp: codes[1] ?? "" },
      headers: browser("hdl_owner"),
    });
    expect(calls).toEqual([
      {
        path: "/v1/track/events",
        body: expect.objectContaining({
          type: "signup",
          identify: { handle: "hdl_owner" },
        }) as unknown,
      },
    ]);
  });

  it("identifies nothing for a sign-in of an existing account", async () => {
    const calls = stubFetch();
    const { auth, links } = setup();
    await signUp(auth, browser());
    await auth.api.signInMagicLink({
      body: { email: "ada@example.com" },
      headers: browser("hdl_login"),
    });
    await auth.api.magicLinkVerify({
      query: { token: links[0] ?? "" },
      headers: browser("hdl_login"),
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).not.toHaveProperty("identify");
  });
});

describe("group-created milestone", () => {
  it("sends the signup of the group with the creator's handle at organization creation", async () => {
    const calls = stubFetch();
    const resolveSignup = vi.fn(
      ({ organization: group }: { organization: { id: string } }) =>
        Promise.resolve({
          participant: { kind: "group" as const, externalId: group.id },
        }),
    );
    const { auth } = setup({ milestone: "group-created", resolveSignup });
    const { headers, response } = await signUp(auth, browser("hdl_creator"));
    // The account creation identifies nothing in group mode.
    expect(calls).toEqual([]);
    const created = await auth.api.createOrganization({
      body: { name: "Acme", slug: "acme" },
      headers: browser("hdl_creator", sessionCookies(headers)),
    });
    expect(resolveSignup).toHaveBeenCalledWith(
      expect.objectContaining({
        user: { id: response.user.id },
        organization: { id: created.id, name: "Acme", slug: "acme" },
      }),
    );
    expect(calls).toEqual([
      {
        path: "/v1/track/events",
        body: {
          type: "signup",
          projectId: "prj_1",
          participant: { kind: "group", externalId: created.id },
          occurredAt: created.createdAt.toISOString(),
          identify: { handle: "hdl_creator" },
        },
      },
    ]);
  });
});

describe("failures", () => {
  it("retries a server error, and sign-up never fails for RefRef", async () => {
    let failures = 2;
    const calls = stubFetch((call) =>
      failures-- > 0 ? json({}, 503) : accept(call),
    );
    const onError = vi.fn();
    const { auth } = setup({ onError });
    await signUp(auth, browser("hdl_browser"));
    expect(calls).toHaveLength(3);
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports a refused signup with the call to send again", async () => {
    stubFetch(() =>
      json({ error: { code: "VALIDATION_ERROR", message: "bad" } }, 400),
    );
    const onError = vi.fn();
    const { auth } = setup({ onError });
    const { response } = await signUp(auth, browser("hdl_browser"));
    expect(response.user.email).toBe("ada@example.com");
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ status: 400, code: "VALIDATION_ERROR" }),
      {
        operation: "signup",
        body: expect.objectContaining({
          identify: { handle: "hdl_browser" },
        }) as unknown,
      },
    );
  });

  it("holds the signup when the reference does not resolve, and reports both calls in order", async () => {
    const calls = stubFetch((call) =>
      call.path === "/v1/identify" && !call.body.handle
        ? json({}, 503)
        : accept(call),
    );
    const onError = vi.fn<NonNullable<RefRefPluginOptions["onError"]>>();
    const { auth, links } = setup({ onError });
    await auth.api.signInMagicLink({
      body: { email: "ada@example.com" },
      headers: browser("hdl_laptop"),
    });
    const verified = await auth.api.magicLinkVerify({
      query: { token: links[0] ?? "" },
      headers: browser("hdl_phone"),
    });
    expect(verified.user.id).toBeTruthy();
    expect(calls.map((call) => call.path)).not.toContain("/v1/track/events");
    expect(onError.mock.calls.map(([, delivery]) => delivery)).toEqual([
      expect.objectContaining({ operation: "identify" }),
      expect.objectContaining({
        operation: "signup",
        body: expect.objectContaining({
          identify: { handle: "hdl_phone" },
        }) as unknown,
      }),
    ]);
  });

  it("treats a conflict of an identification as no identification", async () => {
    stubFetch(() =>
      json({ error: { code: "CONFLICT", message: "identified" } }, 409),
    );
    const onError = vi.fn();
    const { auth } = setup({ milestone: "email-verified", onError });
    await signUp(auth, browser("hdl_taken"));
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports a resolver that throws, and the sign-up still succeeds", async () => {
    const calls = stubFetch();
    const onError = vi.fn();
    const { auth } = setup({
      onError,
      resolveSignup: () => Promise.reject(new Error("no participant")),
    });
    const { response } = await signUp(auth, browser("hdl_browser"));
    expect(response.user.id).toBeTruthy();
    expect(calls).toEqual([]);
    expect(onError).toHaveBeenCalledWith(
      new Error("no participant"),
      undefined,
    );
  });
});

describe("server-set handle cookie", () => {
  it("sets the browser's handle again from the server, readable by the script", async () => {
    stubFetch();
    const { auth } = setup({ cookieDomain: "example.com" });
    const response = await auth.handler(
      new Request("http://localhost:3000/api/auth/refref/handle", {
        method: "POST",
        headers: browser("hdl_safari"),
      }),
    );
    expect(await response.json()).toEqual({ handle: "hdl_safari" });
    expect(response.headers.getSetCookie()).toEqual([
      "refref_handle=hdl_safari; Max-Age=7776000; Domain=example.com; Path=/; SameSite=Lax",
    ]);
  });

  it.each([
    ["https://app.acme.co.uk", "Domain=acme.co.uk; Path=/; Secure"],
    ["https://app.acme.vercel.app", "Domain=acme.vercel.app; Path=/; Secure"],
    ["http://localhost:3000", "Path=/"],
  ])(
    "defaults the domain of %s to the registrable domain",
    async (baseURL, attributes) => {
      stubFetch();
      const { auth } = setup({}, { baseURL });
      const response = await auth.handler(
        new Request(`${baseURL}/api/auth/refref/handle`, {
          method: "POST",
          headers: browser("hdl_safari"),
        }),
      );
      expect(response.headers.getSetCookie()).toEqual([
        `refref_handle=hdl_safari; Max-Age=7776000; ${attributes}; SameSite=Lax`,
      ]);
    },
  );

  it("sets nothing for a browser without a handle", async () => {
    stubFetch();
    const { auth } = setup();
    const response = await auth.handler(
      new Request("http://localhost:3000/api/auth/refref/handle", {
        method: "POST",
        headers: browser("not a handle"),
      }),
    );
    expect(await response.json()).toEqual({ handle: null });
    expect(response.headers.getSetCookie()).toEqual([]);
  });
});
