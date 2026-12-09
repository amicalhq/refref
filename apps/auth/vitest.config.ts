import { defineConfig } from "vitest/config";

// The unit tests need no route generation, React, or Tailwind plugin.
export default defineConfig({
  test: { maxWorkers: "25%", environment: "node" },
});
