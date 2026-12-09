import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "path";
import type { UserConfig } from "vite";

/** The settings of the library build and the app page build. */
export const widgetViteBase = (mode: string): UserConfig => ({
  envDir: import.meta.dirname,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify(mode),
  },
  build: {
    minify: mode === "production" ? "esbuild" : false,
    sourcemap: mode !== "production",
  },
});
