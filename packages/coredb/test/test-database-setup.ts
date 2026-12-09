import { testDatabaseUrl } from "./disposable-postgres.js";

/**
 * Vitest global setup of a database project: fails before the first test
 * when TEST_DATABASE_URL is not set.
 */
export function setup() {
  testDatabaseUrl();
}
