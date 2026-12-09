import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";

/** `GET /health`: 200 when the database answers, else 503. */
export default async function healthRoutes(fastify: FastifyInstance) {
  fastify.get("/health", async (request, reply) => {
    try {
      await fastify.db.execute(sql`SELECT 1`);
      return { ok: true, service: "refref-core" };
    } catch (error) {
      request.log.error({ error }, "Health check failed");
      return reply.code(503).send({ ok: false, service: "refref-core" });
    }
  });
}
