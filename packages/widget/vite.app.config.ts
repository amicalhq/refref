import { defineConfig, loadEnv, mergeConfig, type Plugin } from "vite";
import path from "path";
import { widgetViteBase } from "./vite.shared";

/**
 * The response headers of the app page, as `_headers` at the root of the
 * output, which the Assets server applies. The page connects only to the
 * API that this build puts in the bundle, so the origin comes from the same
 * environment (`.env` files, with `VITE_REFREF_API_ENDPOINT` of the process
 * first).
 */
function pageHeaders(mode: string): Plugin {
  return {
    name: "refref-app-page-headers",
    generateBundle() {
      const endpoint = loadEnv(
        mode,
        import.meta.dirname,
        "VITE_",
      ).VITE_REFREF_API_ENDPOINT;
      if (!endpoint)
        this.warn(
          "VITE_REFREF_API_ENDPOINT is not set: the app page connects to no API.",
        );
      const csp = [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self'",
        `connect-src ${endpoint ? new URL(endpoint).origin : "'none'"}`,
        "img-src https:",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].join("; ");
      this.emitFile({
        type: "asset",
        fileName: "_headers",
        source: `/app/*\n  Content-Security-Policy: ${csp}\n  Referrer-Policy: no-referrer\n`,
      });
    },
  };
}

/**
 * The app page of the Widget, for app WebViews. The library build of
 * vite.config.ts makes one UMD entry, so the page has its own build.
 * `dist/page` holds the files at their Assets paths: the page
 * `app/widget.html` (served at `/app/widget`) and its script and style in
 * `app/`, and `_headers`. The page keeps Vite's default target, for older
 * WebViews.
 */
export default defineConfig(({ mode }) =>
  mergeConfig(widgetViteBase(mode), {
    plugins: [pageHeaders(mode)],
    build: {
      outDir: "dist/page",
      emptyOutDir: true,
      assetsDir: "app",
      rollupOptions: {
        input: path.resolve(import.meta.dirname, "app/widget.html"),
      },
    },
  }),
);
