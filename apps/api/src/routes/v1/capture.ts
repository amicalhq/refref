import type { FastifyInstance } from "fastify";
import { captureHandle } from "@refref/referral";
import { runReferralEffect } from "../../services/referral-service.js";

/**
 * `POST /v1/capture`: the landing script exchanges the
 * handoff of a referral click for the handle of the browser and keeps the
 * handle in a first-party cookie. There is no API key: the handoff is the
 * credential, and the service finds its Project and verifies it. The handle
 * goes only in the response body, which no cache keeps, with the Project's app
 * settings when it has an app. CORS allows every
 * origin without credentials (app.ts), so a landing page of any Project can
 * call it.
 */
export default async function captureRoutes(fastify: FastifyInstance) {
  fastify.post("/capture", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const value = await runReferralEffect(
      request,
      reply,
      captureHandle(request.body),
    );
    return value ?? reply;
  });
}
