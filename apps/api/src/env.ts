import { authEnvSchema, flag } from "@refref/auth";
import { logLevels } from "@refref/utils";
import { z } from "zod";

/**
 * Every environment variable that the API process reads: the variables of
 * the API and the auth variables of `authEnvSchema` in `@refref/auth`. The API
 * builds the same Better Auth configuration as core, to verify API keys.
 */
function envSchema(production: boolean) {
  // A production start must not fall back to a localhost URL.
  const publicUrl = (localDefault: string) =>
    production
      ? z.url({ protocol: /^https?$/ })
      : z.url({ protocol: /^https?$/ }).default(localDefault);
  return z
    .object({
      NODE_ENV: z
        .enum(["development", "test", "production"])
        .default("development"),
      PORT: z.coerce.number().int().min(1).max(65535).default(3001),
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
      // The redirect service: the origin of the share links of the Widget.
      REFERRAL_HOST_URL: publicUrl("http://localhost:3002"),
      // `true` when a reverse proxy is in front of the API: the client IP
      // then comes from the forwarding headers (Fastify `trustProxy`).
      TRUST_PROXY: flag("false"),
      // `true` lets a webhook endpoint that a Workspace API
      // key creates use an http URL or a private address, for local
      // development and tests. Never in production.
      WEBHOOK_ALLOW_PRIVATE_TARGETS: flag("false").refine(
        (allowed) => !(production && allowed),
        {
          message: "Production refuses webhooks to private addresses",
        },
      ),
    })
    .and(authEnvSchema(production));
}

export type ApiEnv = z.infer<ReturnType<typeof envSchema>>;

/**
 * Parses the API environment once at startup. An empty value counts as unset.
 * Throws one message that names each missing or invalid variable and shows no value.
 */
export function parseEnv(source: NodeJS.ProcessEnv): ApiEnv {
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
      `Invalid API environment${production ? " for production" : ""}:`,
      ...problems,
    ].join("\n"),
  );
}
