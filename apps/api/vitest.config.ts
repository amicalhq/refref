import { configDefaults, defineConfig } from "vitest/config";

// `test:run` runs the unit project, on a mock Database; `test:db` runs the
// PostgreSQL project, where each file creates its own database on the server of
// TEST_DATABASE_URL.
export default defineConfig({
  test: {
    maxWorkers: "25%",
    globals: true,
    environment: "node",
    testTimeout: 30000,
    hookTimeout: 30000,
    env: {
      NODE_ENV: "test",
      // Mock database is used via Vitest mocks, but we need a dummy URL
      // to satisfy the plugin's validation
      DATABASE_URL: "postgresql://mock:mock@localhost:5432/mock",
    },
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["test/**/*.test.ts"],
          exclude: [...configDefaults.exclude, "test/**/*.db.test.ts"],
          setupFiles: ["./test/setup.ts"],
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
