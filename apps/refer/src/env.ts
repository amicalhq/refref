import { logLevels } from "@refref/utils";
import { z } from "zod";

/** Every environment variable that the redirect service reads. */
const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3002),
  HOST: z.string().default("0.0.0.0"),
  LOG_LEVEL: z.enum(logLevels).default("info"),
  // A scheme check only: postgres.js also accepts multi-host and Unix-socket
  // URLs, which a strict URL parser rejects.
  DATABASE_URL: z
    .string()
    .regex(
      /^postgres(ql)?:\/\//,
      "Expected a postgres:// or postgresql:// URL",
    ),
});

export type ReferEnv = z.infer<typeof envSchema>;

/**
 * Parses the redirect service environment once at startup. An empty value counts as unset.
 * Throws one message that names each missing or invalid variable and shows no value.
 */
export function parseEnv(source: NodeJS.ProcessEnv): ReferEnv {
  const values = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== ""),
  );
  const result = envSchema.safeParse(values);
  if (result.success) return result.data;
  const problems = result.error.issues.map(({ path, message }) => {
    const name = String(path[0]);
    return values[name] === undefined
      ? `- ${name} is missing`
      : `- ${name} is invalid: ${message}`;
  });
  throw new Error(
    ["Invalid redirect service environment:", ...problems].join("\n"),
  );
}
