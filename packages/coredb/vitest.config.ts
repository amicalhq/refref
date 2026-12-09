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
          include: ["test/**/*.integration.test.ts"],
          globalSetup: ["./test/test-database-setup.ts"],
          // As the other database projects: a migration test that takes 4 s
          // alone takes 25 s while an e2e run loads the machine.
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
