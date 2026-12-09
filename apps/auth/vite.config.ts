import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { authAppConfigFromEnv, coreURLFromEnv } from "./src/lib/config";

/**
 * An invalid build variable stops the build or the dev server, not the page.
 * The check reads the `.env` files of the Vite `envDir`.
 */
function buildVariables(): Plugin {
  return {
    name: "refref-build-variables",
    configResolved(config) {
      const env = loadEnv(config.mode, config.envDir);
      coreURLFromEnv(env);
      authAppConfigFromEnv(env);
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    buildVariables(),
    // Generates src/routeTree.gen.ts from src/routes. It must come before
    // the React plugin.
    tanstackRouter({ target: "react" }),
    react(),
    tailwindcss(),
  ],
  // The port that core names in its default `AUTH_APP_URL`.
  server: { port: 3006, strictPort: true },
  preview: { port: 3006, strictPort: true },
});
