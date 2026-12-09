import Fastify, {
  type FastifyInstance,
  type FastifyPluginAsync,
  type FastifyRequest,
} from "fastify";
import cors from "@fastify/cors";
import { drizzle } from "drizzle-orm/postgres-js";
import {
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import postgres from "postgres";
import { appsV1Prefix } from "@refref/api-contracts/apps/v1";
import { authConfigFromEnv, getAuth, type EmailSender } from "@refref/auth";
import { schema, type DBType } from "@refref/coredb";
import {
  coredbPlugin,
  errorServerOptions,
  errorsPlugin,
  notFoundHandler,
  serializeRequest,
  type RequestLimit,
} from "@refref/utils";
import authRoutes from "./auth.js";
import consoleRoutes from "./console-routes.js";
import consoleScope from "./console.js";
import type { CoreEnv } from "./env.js";
import healthRoutes from "./health.js";
import { logCause } from "./log-cause.js";
import { startReferralWorker } from "./referral-worker.js";

/** The request limit of `/apps/v1`: one user in a window of one minute. */
const consoleRequestLimit: RequestLimit = { max: 600, windowMs: 60_000 };

/**
 * The server of the first-party browser apps: Better Auth at `/api/auth/*`
 * and the guarded Console scope of `/apps/v1`. With
 * `REFERRAL_WORKER_ENABLED`, it also runs the referral worker.
 */
export async function buildApp(options: {
  env: CoreEnv;
  /** A database to use instead of a new connection to `DATABASE_URL`. */
  db?: DBType;
  /**
   * The routes of the Console scope instead of the Console routes. Only
   * the guard tests give routes.
   */
  consoleRoutes?: FastifyPluginAsync;
  /** The request limit of the Console scope. Only tests give one. */
  requestLimit?: RequestLimit;
  /** Where the log lines go instead of stdout. Only tests give one. */
  logStream?: { write(line: string): void };
  /**
   * Sends the verification, password reset, and invitation emails. Default:
   * each email goes to the log (`logEmailSender`).
   */
  sendEmail?: EmailSender;
}): Promise<FastifyInstance> {
  const { env } = options;
  let client: postgres.Sql | undefined;
  let db = options.db;
  if (!db) {
    client = postgres(env.DATABASE_URL);
    db = drizzle(client, { schema });
  }

  // A stack can name paths and values that a message does not, so a cause
  // has its stack only at debug level or in development.
  const causeStack =
    env.NODE_ENV === "development" ||
    env.LOG_LEVEL === "debug" ||
    env.LOG_LEVEL === "trace";
  const serializeCause = (cause: unknown) => logCause(cause, causeStack);
  const app = Fastify({
    ...errorServerOptions,
    // Behind a reverse proxy, the client IP comes from the forwarding
    // headers.
    trustProxy: env.TRUST_PROXY,
    logger: {
      level: env.LOG_LEVEL,
      ...(options.logStream && { stream: options.logStream }),
      serializers: {
        // No log line holds a sign-in link. The query string of a
        // verification link or an OAuth callback holds a token or a code,
        // so the request log has the path only.
        req: (request: FastifyRequest) => ({
          ...serializeRequest(request),
          host: request.host,
          remoteAddress: request.ip,
        }),
        // `error` is a caught exception and `cause` the cause of a failure
        // that a package returns. The `err` field of a request error keeps
        // the Fastify serializer.
        cause: serializeCause,
        error: serializeCause,
      },
    },
  });

  let stopWorker: (() => Promise<void>) | undefined;
  app.addHook("onClose", async () => {
    // The running pass ends before its pool closes.
    await stopWorker?.();
    await client?.end({ timeout: 5 });
  });

  await app.register(errorsPlugin);
  // Credentialed CORS only for a trusted origin. Another origin gets no CORS
  // headers, and its preflight gets 404.
  const origins = new Set(env.TRUSTED_ORIGINS);
  await app.register(cors, {
    origin: (origin, callback) =>
      callback(null, origin !== undefined && origins.has(origin)),
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type"],
    maxAge: 7200,
  });
  await app.register(coredbPlugin, { db });

  // One Better Auth configuration, with the core URL as its base URL and the
  // auth app as the base of email links. `apps/api` builds it from the same
  // variables. Its default email sender writes each email to the log.
  const auth = getAuth(
    authConfigFromEnv(env, {
      db,
      schema,
      logger: {
        info: (message, meta) => app.log.info(meta ?? {}, message),
        error: (message, meta) => app.log.error(meta ?? {}, message),
      },
      sendEmail: options.sendEmail,
    }),
  );
  const webhookTransport = {
    allowPrivateTargets: env.WEBHOOK_ALLOW_PRIVATE_TARGETS,
  };

  await app.register(healthRoutes);
  await app.register(authRoutes, {
    auth,
    baseURL: env.CORE_URL,
    consoleOrigins: env.TRUSTED_ORIGINS,
  });
  // The Console API. An unknown path of the prefix gets the not-found answer
  // of this scope, without a guard. The Zod compilers validate each request
  // and serialize each response.
  await app.register(
    async (apps) => {
      apps.setNotFoundHandler(notFoundHandler);
      apps.setValidatorCompiler(validatorCompiler);
      apps.setSerializerCompiler(serializerCompiler);
      await apps.register(consoleScope, {
        auth,
        trustedOrigins: env.TRUSTED_ORIGINS,
        requestLimit: options.requestLimit ?? consoleRequestLimit,
        routes:
          options.consoleRoutes ??
          (async (scope) => {
            await scope.register(consoleRoutes, {
              webhookTransport,
              leaveWorkspace: (userId, workspaceId) =>
                auth.leaveWorkspace(userId, workspaceId),
            });
          }),
      });
    },
    { prefix: appsV1Prefix },
  );

  if (env.REFERRAL_WORKER_ENABLED)
    app.addHook("onReady", async () => {
      stopWorker = startReferralWorker(db, app.log, webhookTransport);
    });
  return app;
}
