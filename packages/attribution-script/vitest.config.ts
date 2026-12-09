import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    maxWorkers: "25%",
    globals: true,
    environment: "jsdom",
    testTimeout: 30000,
    hookTimeout: 30000,
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
});
