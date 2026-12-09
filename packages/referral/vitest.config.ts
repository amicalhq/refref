import { defineConfig } from "vitest/config";

// `test:run` runs the unit project; `test:db` runs the PostgreSQL project.
export default defineConfig({
  test: {
    maxWorkers: "25%",
    projects: [
      { test: { name: "unit", include: ["src/**/*.test.ts"] } },
      {
        test: {
          name: "db",
          globalSetup: ["../coredb/test/test-database-setup.ts"],
          include: ["test/**/*.integration.test.ts"],
          // A test that takes under a second alone passes 5 s while other
          // database suites share the machine.
          testTimeout: 30_000,
          // The first hook of a migration chain builds the template database.
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
