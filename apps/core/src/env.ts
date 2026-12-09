import { authEnvSchema, flag } from "@refref/auth";
import { logLevels } from "@refref/utils";
import { z } from "zod";

/**
 * Every environment variable that the core process reads: the variables of
 * core and the auth variables of `authEnvSchema` in `@refref/auth`, which
 * `apps/api` also reads.
 */
function envSchema(production: boolean) {
  return z
    .object({
      NODE_ENV: z
        .enum(["development", "test", "production"])
        .default("development"),
      PORT: z.coerce.number().int().min(1).max(65535).default(3004),
      HOST: z.string().default("0.0.0.0"),
      LOG_LEVEL: z.enum(logLevels).default("info"),
      // A scheme check only: postgres.js also accepts multi-host and
      // Unix-socket URLs, which a strict URL parser rejects.
      DATABASE_URL: z
        .string()
        .regex(
          /^postgres(ql)?:\/\//,
          "Expected a postgres:// or postgresql:// URL",
        ),
      // `true` starts the referral worker. Only one core process of a
      // deployment runs the worker; every other core process sets `false`.
      REFERRAL_WORKER_ENABLED: flag("true"),
      // `true` when a reverse proxy is in front of core: the client IP then
      // comes from the forwarding headers (Fastify `trustProxy`).
      TRUST_PROXY: flag("false"),
      // `true` lets webhooks go to http URLs and private addresses, for
      // local development and tests. Never in production.
      WEBHOOK_ALLOW_PRIVATE_TARGETS: flag("false").refine(
        (allowed) => !(production && allowed),
        { message: "Production refuses webhooks to private addresses" },
      ),
    })
    .and(authEnvSchema(production));
}

export type CoreEnv = z.infer<ReturnType<typeof envSchema>>;

/**
 * Parses the core environment once at startup. An empty value counts as
 * unset. Throws one message that names each missing or invalid variable and
 * shows no value.
 */
export function parseEnv(source: NodeJS.ProcessEnv): CoreEnv {
  const values = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== ""),
  );
  const production = values.NODE_ENV === "production";
  const result = envSchema(production).safeParse(values);
  if (result.success) return result.data;
  const problems = result.error.issues.map(({ path, message }) => {
    const name = String(path[0]);
    return values[name] === undefined
      ? `- ${name} is missing`
      : `- ${name} is invalid: ${message}`;
  });
  throw new Error(
    [
      `Invalid core environment${production ? " for production" : ""}:`,
      ...problems,
    ].join("\n"),
  );
}
