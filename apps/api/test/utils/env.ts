import { parseEnv } from "../../src/env.js";

/** A silent production configuration for an app with an injected Database. */
export const silentProductionEnv = parseEnv({
  NODE_ENV: "production",
  LOG_LEVEL: "silent",
  DATABASE_URL: "postgresql://mock:mock@localhost:5432/mock",
  APP_URL: "https://console.example.test",
  REFERRAL_HOST_URL: "https://refer.example.test",
  CORE_URL: "https://core.example.test",
  AUTH_APP_URL: "https://auth.example.test",
  BETTER_AUTH_SECRET: "test-secret",
});
