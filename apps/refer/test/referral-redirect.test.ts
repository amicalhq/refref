import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { connect } from "node:net";
import { text } from "node:stream/consumers";
import { Effect } from "effect";
import { createDb } from "@refref/coredb";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/env.js";
import type { FastifyInstance } from "fastify";

/** The `requestId` of each error body: the Fastify request id. */
const requestId = expect.stringMatching(/^rq_[a-z0-9]{16}$/) as unknown;

const { createTouch, arrivalDestination } = vi.hoisted(() => ({
  createTouch:
    vi.fn<
      (
        principal: unknown,
        input: { sourceKey: string; referralLinkId?: string },
      ) => unknown
    >(),
  arrivalDestination:
    vi.fn<
      (
        db: unknown,
        projectId: string,
        programId: string,
        candidates: readonly (string | null | undefined)[],
      ) => Promise<string | null>
    >(),
}));
vi.mock("@refref/referral", () => ({ createTouch, arrivalDestination }));

describe("canonical referral redirects", () => {
  let app: FastifyInstance;
  const db = createDb("mock-url");
  beforeEach(async () => {
    vi.clearAllMocks();
    arrivalDestination.mockResolvedValue(null);
    vi.mocked(db.query.referralCode).findFirst.mockResolvedValue({
      id: "code-a",
      code: "abc1234",
      projectId: "project-a",
      participantId: "participant-a",
      programId: "program-a",
    } as Awaited<ReturnType<typeof db.query.referralCode.findFirst>>);
    vi.mocked(db.query.project).findFirst.mockResolvedValue({
      id: "project-a",
      workspaceId: "workspace-a",
      slug: "acme",
      url: "https://acme.example.test",
    } as Awaited<ReturnType<typeof db.query.project.findFirst>>);
    vi.mocked(db.query.referralLink).findFirst.mockResolvedValue({
      id: "link-a",
      refCodeId: "code-a",
      destinationUrl: "https://acme.example.test/spring",
    } as Awaited<ReturnType<typeof db.query.referralLink.findFirst>>);
    createTouch.mockReturnValue(
      Effect.succeed({
        handoffToken: "signed-handoff",
        touchId: "touch-a",
        enrollmentId: "enrollment-a",
        programId: "program-a",
        landingPageUrl: "https://example.test/landing?campaign=spring#intro",
      }),
    );
    app = await buildApp({ env: parseEnv(process.env), db });
  });
  afterEach(async () => {
    await app.close();
  });

  it.each(["/abc1234", "/acme/my-link"])(
    "%s records a new arrival and preserves the landing URL",
    async (url) => {
      const first = await app.inject(url);
      const second = await app.inject(url);
      expect(first.statusCode).toBe(307);
      const destination = new URL(first.headers.location!);
      expect(destination.searchParams.get("campaign")).toBe("spring");
      expect(destination.hash).toBe("#intro");
      expect(destination.searchParams.get("refref_handoff")).toBe(
        "signed-handoff",
      );
      expect([...destination.searchParams.keys()]).toEqual([
        "campaign",
        "refref_handoff",
      ]);
      expect(first.headers["cache-control"]).toBe("no-store");
      expect(first.headers["referrer-policy"]).toBe("no-referrer");
      expect(second.statusCode).toBe(307);
      expect(createTouch.mock.calls[0]![0]).toEqual({
        workspaceId: "workspace-a",
        kind: "system",
        id: "redirect",
      });
      expect(createTouch.mock.calls[0]![1].sourceKey).not.toBe(
        createTouch.mock.calls[1]![1].sourceKey,
      );
      // The landing page comes from the recorded touch's Program.
      expect(
        vi.mocked(db.query.programEnrollment).findFirst.mock.calls,
      ).toHaveLength(0);
      expect(vi.mocked(db.query.program).findFirst.mock.calls).toHaveLength(0);
    },
  );
  describe("deep links and link destinations", () => {
    it("sends a code arrival to an allowed ?to= page with the handoff", async () => {
      arrivalDestination.mockResolvedValue("https://acme.example.test/pricing");
      const response = await app.inject(
        "/abc1234?to=https%3A%2F%2Facme.example.test%2Fpricing",
      );
      expect(response.statusCode).toBe(307);
      expect(response.headers.location).toBe(
        "https://acme.example.test/pricing?refref_handoff=signed-handoff",
      );
      expect(arrivalDestination.mock.calls[0]!.slice(1)).toEqual([
        "project-a",
        "program-a",
        ["https://acme.example.test/pricing", undefined],
      ]);
      // A code arrival names no link.
      expect(createTouch.mock.calls[0]![1].referralLinkId).toBeUndefined();
    });

    it("keeps the landing page when the ?to= page is refused", async () => {
      const response = await app.inject("/abc1234?to=https%3A%2F%2Fevil.test");
      expect(response.statusCode).toBe(307);
      expect(new URL(response.headers.location!).origin).toBe(
        "https://example.test",
      );
    });

    it("records the link of a vanity arrival and offers its destination after ?to=", async () => {
      const response = await app.inject("/acme/my-link?to=x");
      expect(response.statusCode).toBe(307);
      expect(createTouch.mock.calls[0]![1].referralLinkId).toBe("link-a");
      expect(arrivalDestination.mock.calls[0]![3]).toEqual([
        "x",
        "https://acme.example.test/spring",
      ]);
    });

    it("sends a rejected arrival to the allowed page without a handoff", async () => {
      arrivalDestination.mockResolvedValue("https://acme.example.test/spring");
      createTouch.mockReturnValue(
        Effect.fail({
          _tag: "ReferralError",
          code: "invalid",
          message: "The Program is not active at this arrival.",
        }),
      );
      const response = await app.inject("/acme/my-link");
      expect(response.statusCode).toBe(307);
      expect(response.headers.location).toBe(
        "https://acme.example.test/spring",
      );
    });
  });

  it("returns 404 without recording a touch for missing code", async () => {
    vi.mocked(db.query.referralCode).findFirst.mockResolvedValueOnce(undefined);
    const response = await app.inject("/missing");
    expect(response.statusCode).toBe(404);
    // Error bodies use the API envelope with the /v1 codes.
    expect(response.json()).toEqual({
      error: {
        code: "NOT_FOUND",
        message: "Referral code not found",
        requestId,
      },
    });
    expect(createTouch).not.toHaveBeenCalled();
  });
  it("takes a failed arrival's status from its error code", async () => {
    createTouch.mockReturnValue(
      Effect.fail({
        _tag: "ReferralError",
        code: "conflict",
        message: "Source key already identifies another arrival.",
      }),
    );
    const response = await app.inject("/abc1234");
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      error: {
        code: "CONFLICT",
        message: "Source key already identifies another arrival.",
        requestId,
      },
    });
  });
  it("returns the envelope for an unknown route", async () => {
    const response = await app.inject("/a/b/c");
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({
      error: { code: "NOT_FOUND", requestId },
    });
  });
  it("returns the envelope with RATE_LIMIT_EXCEEDED when the rate limit refuses a request", async () => {
    // A probe route with its own limit of one request; the other options,
    // such as the error response, come from the global rate limit.
    app.get(
      "/probe/rate-limit",
      { config: { rateLimit: { max: 1, timeWindow: "1 minute" } } },
      () => ({ ok: true }),
    );
    expect((await app.inject("/probe/rate-limit")).statusCode).toBe(200);
    const response = await app.inject("/probe/rate-limit");
    expect(response.statusCode).toBe(429);
    expect(response.json()).toEqual({
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: "Rate limit exceeded. Please try again later.",
        requestId,
      },
    });
  });
  // Fastify finds these errors before routing, so the error handler does not
  // receive them (FST_ERR_BAD_URL and FST_ERR_MAX_PARAM_LENGTH).
  it.each([
    { url: "/%E0", status: 400 },
    { url: "/acme/%E0", status: 400 },
    { url: `/${"a".repeat(101)}`, status: 414 },
    { url: `/acme/${"a".repeat(101)}`, status: 414 },
  ])("returns the envelope with $status for $url", async ({ url, status }) => {
    const response = await app.inject(url);
    expect(response.statusCode).toBe(status);
    expect(response.json()).toEqual({
      error: {
        code: "INVALID_REQUEST",
        message: expect.any(String) as unknown,
        requestId,
      },
    });
    expect(createTouch).not.toHaveBeenCalled();
  });
  // Node.js rejects this request before Fastify makes a request object, so
  // the body has no requestId.
  it("returns the envelope for a request that is not valid HTTP", async () => {
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    const socket = connect(Number(new URL(address).port), "127.0.0.1");
    socket.write("GET / HTTP/1.1\r\nBad Header\r\n\r\n");
    const response = await text(socket);
    expect(response).toMatch(/^HTTP\/1\.1 400 Bad Request\r\n/);
    expect(
      JSON.parse(response.slice(response.indexOf("\r\n\r\n") + 4)),
    ).toEqual({ error: { code: "INVALID_REQUEST", message: "Bad Request" } });
  });
  it.each(["/abc1234", "/acme/my-link"])(
    "%s sends a rejected arrival to the Project URL without a handoff",
    async (url) => {
      createTouch.mockReturnValue(
        Effect.fail({
          _tag: "ReferralError",
          code: "invalid",
          message: "The Referrer has no enrollment at this arrival.",
        }),
      );
      const response = await app.inject(url);
      expect(response.statusCode).toBe(307);
      expect(response.headers.location).toBe("https://acme.example.test");
      expect(response.headers.location).not.toContain("refref_handoff");
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.headers["referrer-policy"]).toBe("no-referrer");
    },
  );
  it("returns 404 for a rejected arrival of a Project without a website", async () => {
    vi.mocked(db.query.project).findFirst.mockResolvedValue({
      id: "project-a",
      workspaceId: "workspace-a",
      slug: "acme",
      url: null,
    } as Awaited<ReturnType<typeof db.query.project.findFirst>>);
    createTouch.mockReturnValue(
      Effect.fail({
        _tag: "ReferralError",
        code: "invalid",
        message: "The Program has no HTTP(S) landing page.",
      }),
    );
    const response = await app.inject("/abc1234");
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: {
        code: "NOT_FOUND",
        message: "This referral link has no page",
        requestId,
      },
    });
  });
  it("returns 404 without recording a touch for an unknown Project slug or vanity slug", async () => {
    vi.mocked(db.query.project).findFirst.mockResolvedValueOnce(undefined);
    expect((await app.inject("/missing/my-link")).statusCode).toBe(404);
    vi.mocked(db.query.referralLink).findFirst.mockResolvedValueOnce(undefined);
    expect((await app.inject("/acme/missing")).statusCode).toBe(404);
    expect(createTouch).not.toHaveBeenCalled();
  });
  it("does not disclose unexpected database defects", async () => {
    createTouch.mockReturnValue(
      Effect.die(new Error("private database details")),
    );
    const response = await app.inject("/abc1234");
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Internal Server Error",
        requestId,
      },
    });
  });
});
