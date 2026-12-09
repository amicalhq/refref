import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { request } from "playwright";
import { startTestServer, stopTestServer } from "./utils/testServer.js";
import type { APIRequestContext } from "playwright";

describe("OpenAPI Endpoint", () => {
  let apiContext: APIRequestContext;
  let baseURL: string;

  beforeAll(async () => {
    // Start test server
    const { url } = await startTestServer();
    baseURL = url;

    // Create Playwright API request context
    apiContext = await request.newContext({
      baseURL,
    });
  });

  afterAll(async () => {
    // Clean up
    await apiContext.dispose();
    await stopTestServer();
  });

  describe("GET /openapi", () => {
    it("should return OpenAPI spec as YAML", async () => {
      const response = await apiContext.get("/openapi");

      expect(response.ok()).toBe(true);
      expect(response.status()).toBe(200);

      const contentType = response.headers()["content-type"];
      expect(contentType).toContain("text/yaml");
    });

    it("should contain valid OpenAPI 3.1.0 spec", async () => {
      const response = await apiContext.get("/openapi");
      const body = await response.text();

      // Check for OpenAPI version
      expect(body).toContain("openapi: 3.1.0");

      // Check for basic info
      expect(body).toContain("title: RefRef API");
      expect(body).toContain("version: 0.1.0");

      // Check for health endpoint paths
      expect(body).toContain("paths:");
      expect(body).toContain("/:");
      expect(body).toContain("/health:");

      // Check for components/schemas
      expect(body).toContain("components:");
      expect(body).toContain("schemas:");
      expect(body).toContain("HealthResponse:");
    });

    it("should include health endpoint documentation", async () => {
      const response = await apiContext.get("/openapi");
      const body = await response.text();

      // Check for health endpoint operations
      expect(body).toContain("operationId: getHealth");
      expect(body).toContain("operationId: getRootHealth");

      // Check for response codes
      expect(body).toMatch(/['"]200['"]:/);
      expect(body).toMatch(/['"]503['"]:/);

      // Check for tags
      expect(body).toContain("tags:");
      expect(body).toContain("- Health");
    });

    it("documents canonical capture, participants, and Widget authentication", async () => {
      const response = await apiContext.get("/openapi");
      const body = await response.text();
      for (const path of [
        "/v1/enrollments:",
        "/v1/capture:",
        "/v1/identify:",
        "/v1/track/events:",
        "/v1/benefit-rules:",
        "/v1/reward-rules:",
        "/v1/purchase-adjustments:",
      ])
        expect(body).toContain(path);
      expect(body).toContain("refref-widget+jwt");
      expect(body).toContain("widget:read");
      // The Widget JWT names the participant by its external ID and kind.
      expect(body).toContain("sub the external ID of the participant");
      expect(body).toContain("participantKind");
      // It names the Program, which gives the Project.
      expect(body).toContain("programId the referral Program of the Widget");
      // A trusted call names the participant; there is no registration.
      for (const retired of [
        "/v1/identities/",
        "/v1/referrers:",
        "/v1/track/signup:",
        "/v1/track/purchase:",
        // Facts carry no browser evidence.
        "/v1/attribution/contexts",
        "/v1/evidence/binding:",
        "attributionEvidence",
        "externalCustomerId",
        "actorExternalUserId",
        "canonical Referrer ID",
      ])
        expect(body).not.toContain(retired);
      expect(body).not.toContain('"verifier"');
    });
  });
});
