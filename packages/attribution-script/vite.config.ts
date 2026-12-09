import { defineConfig } from "vite";
import dts from "vite-plugin-dts";
import { resolve } from "path";
import path from "path";

export default defineConfig(({ mode }) => ({
  envDir: import.meta.dirname,
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  plugins: [
    // to emit types for dev purposes?
    dts({
      insertTypesEntry: true,
      outDirs: "dist/types",
      exclude: ["src/**/*.test.ts"],
    }),
  ],
  build: {
    target: "esnext",
    lib: {
      entry: resolve(import.meta.dirname, "src/index.ts"),
      name: "RefRefAttribution",
      fileName: (format) => `attribution-script.${format}.js`,
      formats: ["es", "umd"],
    },
    minify: mode === "production" ? "esbuild" : false,
    cssCodeSplit: false,
    sourcemap: mode !== "production",
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      treeshake: {
        moduleSideEffects: false,
      },
    },
  },
}));
