import type { DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import {
  processAttributionBatch,
  processRewardBatch,
  processAdjustmentBatch,
  processWebhookBatch,
  type Principal,
  type WebhookTransport,
} from "@refref/referral";
import { Effect } from "effect";
import type { FastifyBaseLogger } from "fastify";

/**
 * One bounded pass per Project; state and retry deadlines live in PostgreSQL.
 * The pass then sends the due webhook deliveries of every Project.
 */
export async function drainReferralWork(
  db: DBType,
  logger: Pick<FastifyBaseLogger, "error"> | undefined,
  webhookTransport: WebhookTransport,
) {
  const projects = await db.query.project.findMany({
    columns: { id: true, workspaceId: true },
  });
  for (const project of projects) {
    const principal: Principal = {
      workspaceId: project.workspaceId,
      kind: "system",
      id: "worker",
    };
    for (const processBatch of [
      processAttributionBatch,
      processRewardBatch,
      processAdjustmentBatch,
    ]) {
      try {
        const counts = await Effect.runPromise(
          processBatch(principal, { projectId: project.id, limit: 100 }).pipe(
            Effect.provideService(Database, db),
          ),
        );
        // A failed item is recorded for retry and does not stop its batch.
        for (const failure of counts.failures) {
          if (!logger)
            throw new Error(
              `Referral queue item ${failure.id} failed:\n${failure.cause}`,
            );
          logger.error(
            { projectId: project.id, itemId: failure.id, cause: failure.cause },
            "Referral queue item failed",
          );
        }
      } catch (error) {
        // A failed transaction leaves durable work eligible for the next pass.
        if (!logger) throw error;
        logger.error(
          { error, projectId: project.id },
          "Referral worker batch failed",
        );
      }
    }
  }
  try {
    // A failed attempt waits for its backoff in its delivery row.
    const { failures } = await processWebhookBatch(db, webhookTransport);
    for (const failure of failures)
      logger?.error(failure, "Webhook delivery settle failed");
  } catch (error) {
    if (!logger) throw error;
    logger.error({ error }, "Webhook delivery pass failed");
  }
}

/** Schedule only after a pass settles, so passes never overlap. */
export function startReferralWorker(
  db: DBType,
  logger: Pick<FastifyBaseLogger, "error">,
  webhookTransport: WebhookTransport,
  intervalMs = 1000,
) {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let current: Promise<void>;
  const run = () => {
    current = drainReferralWork(db, logger, webhookTransport)
      .catch((error: unknown) => {
        logger.error({ error }, "Referral worker discovery failed");
      })
      .finally(() => {
        if (!stopped) {
          timer = setTimeout(run, intervalMs);
          timer.unref();
        }
      });
  };
  run();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await current;
  };
}
