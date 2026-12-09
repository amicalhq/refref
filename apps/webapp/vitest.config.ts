import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// The route tests render src/routeTree.gen.ts, which the build generates and
// Git holds, so the tests need no route generation or Tailwind plugin.
export default defineConfig({
  plugins: [react()],
  test: { maxWorkers: "25%", environment: "node" },
});
