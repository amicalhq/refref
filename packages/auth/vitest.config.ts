import { defineConfig } from "vitest/config";

// `test:db` runs the PostgreSQL tests under test/.
export default defineConfig({
  test: {
    maxWorkers: "25%",
    include: ["test/**/*.test.ts"],
    globalSetup: ["../coredb/test/test-database-setup.ts"],
    // As the other database projects, for runs on a loaded machine.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
