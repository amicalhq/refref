import { configDefaults, defineConfig } from "vitest/config";

// `test:run` runs the unit project; `test:db` runs the PostgreSQL project.
export default defineConfig({
  test: {
    maxWorkers: "25%",
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      BETTER_AUTH_SECRET: "core-test-secret-0123456789abcdef",
    },
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["test/**/*.test.ts"],
          exclude: [...configDefaults.exclude, "test/**/*.db.test.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "db",
          include: ["test/**/*.db.test.ts"],
          globalSetup: ["../../packages/coredb/test/test-database-setup.ts"],
        },
      },
    ],
  },
});
