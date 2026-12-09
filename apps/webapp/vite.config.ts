import { gzipSync } from "node:zlib";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { webappConfigFromEnv } from "./src/lib/env";

/**
 * The bundle size budget, in gzip kB: the JavaScript that the first load of
 * each page needs, and each chunk that the entry does not import. A larger
 * build fails.
 */
const budget = { firstLoadKB: 350, chunkKB: 100 };

/** The route file of a route component chunk, relative to `src/routes`. */
const routeFile = /\/src\/routes\/(.+\.tsx)\?tsr-split=component$/;

function bundleBudget(): Plugin {
  return {
    name: "refref-bundle-budget",
    apply: "build",
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).flatMap((output) =>
        output.type === "chunk" ? [output] : [],
      );
      const gzipKB = new Map(
        chunks.map((chunk) => [
          chunk.fileName,
          gzipSync(chunk.code).length / 1024,
        ]),
      );
      /** The chunks of `roots` and their static imports, and their size. */
      const load = (roots: string[]) => {
        const loaded = new Set<string>();
        const visit = (fileName: string) => {
          if (loaded.has(fileName)) return;
          loaded.add(fileName);
          const output = bundle[fileName];
          if (output?.type === "chunk") output.imports.forEach(visit);
        };
        roots.forEach(visit);
        return {
          loaded,
          kB: [...loaded].reduce(
            (total, fileName) => total + (gzipKB.get(fileName) ?? 0),
            0,
          ),
        };
      };
      const entry = chunks
        .filter((chunk) => chunk.isEntry)
        .map((chunk) => chunk.fileName);
      const routes = new Map(
        chunks.flatMap((chunk) => {
          const file = routeFile.exec(chunk.facadeModuleId ?? "")?.[1];
          return file ? [[file, chunk.fileName] as const] : [];
        }),
      );
      // Without route chunks, the budget would measure only the entry.
      if (routes.size === 0)
        this.error("Bundle size budget: the build has no route chunks");
      // A page loads the entry, its route, and the layout routes around it:
      // `a/b/c.tsx` renders in `a.tsx` and `a/b.tsx`.
      const pages = [...routes.keys()].map((file) => {
        const segments = file.replace(/\.tsx$/, "").split("/");
        const files = segments.map(
          (_segment, index) => `${segments.slice(0, index + 1).join("/")}.tsx`,
        );
        return {
          file,
          kB: load([
            ...entry,
            ...files.flatMap((route) => routes.get(route) ?? []),
          ]).kB,
        };
      });
      const initial = load(entry);
      const largest = pages.reduce(
        (max, page) => (page.kB > max.kB ? page : max),
        { file: "the entry", kB: initial.kB },
      );
      const errors = [
        ...(largest.kB > budget.firstLoadKB
          ? [
              `the first load of ${largest.file} is ${largest.kB.toFixed(1)} kB gzip (budget ${budget.firstLoadKB} kB)`,
            ]
          : []),
        ...chunks.flatMap((chunk) => {
          if (initial.loaded.has(chunk.fileName)) return [];
          const size = gzipKB.get(chunk.fileName) ?? 0;
          return size > budget.chunkKB
            ? [
                `${chunk.fileName} is ${size.toFixed(1)} kB gzip (budget ${budget.chunkKB} kB)`,
              ]
            : [];
        }),
      ];
      if (errors.length > 0)
        this.error(`Bundle size budget exceeded: ${errors.join("; ")}`);
      this.info(
        `largest first load ${largest.kB.toFixed(1)} kB gzip, ${largest.file} (budget ${budget.firstLoadKB} kB)`,
      );
    },
  };
}

/**
 * An invalid build variable stops the build or the dev server, not the page.
 * The check reads the `.env` files of the Vite `envDir`.
 */
function buildVariables(): Plugin {
  return {
    name: "refref-build-variables",
    configResolved(config) {
      webappConfigFromEnv(loadEnv(config.mode, config.envDir));
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    buildVariables(),
    // Generates src/routeTree.gen.ts from src/routes, and puts each route component in its own chunk. It must come before the
    // React plugin.
    tanstackRouter({ target: "react", autoCodeSplitting: true }),
    react(),
    tailwindcss(),
    bundleBudget(),
  ],
  build: {
    // A Workspace ID is the first path segment, and no ID starts with "_",
    // so no page can take this folder.
    assetsDir: "_assets",
  },
  server: { port: 3000, strictPort: true },
  preview: { port: 3000, strictPort: true },
});
