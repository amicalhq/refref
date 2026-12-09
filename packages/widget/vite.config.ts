import { gzipSync } from "node:zlib";
import { defineConfig, mergeConfig, type Plugin } from "vite";
import path from "path";
import dts from "vite-plugin-dts";
import { widgetViteBase } from "./vite.shared";

/**
 * The size budget of the Widget bundle that host pages load (the UMD file
 * that `apps/assets` serves), in gzip kB. A larger production build fails.
 */
const budgetKB = 210;

function bundleBudget(): Plugin {
  return {
    name: "refref-widget-budget",
    apply: (_config, { mode }) => mode === "production",
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== "chunk" || !output.fileName.includes(".umd."))
          continue;
        const kB = gzipSync(output.code).length / 1024;
        if (kB > budgetKB)
          this.error(
            `Widget bundle budget: ${output.fileName} is ${kB.toFixed(1)} kB gzip (budget ${budgetKB} kB)`,
          );
      }
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) =>
  mergeConfig(widgetViteBase(mode), {
    plugins: [
      bundleBudget(),
      dts({
        insertTypesEntry: true,
        outDirs: "dist/types",
        exclude: ["src/**/*.test.ts", "src/**/*.test.tsx"],
      }),
    ],
    build: {
      target: "esnext",
      lib: {
        entry: path.resolve(import.meta.dirname, "src/widget/index.tsx"),
        name: "Widget",
        fileName: (format: string) => `widget.${format}.js`,
        formats: ["es", "umd"],
      },
      cssCodeSplit: false,
      outDir: "dist",
      emptyOutDir: true,
      rollupOptions: {
        treeshake: {
          moduleSideEffects: false,
        },
      },
    },
  }),
);
