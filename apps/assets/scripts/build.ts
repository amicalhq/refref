#!/usr/bin/env tsx

import { copyFile, cp, mkdir, readFile, rm, stat } from "fs/promises";
import { join, dirname, resolve } from "path";
import { fileURLToPath } from "url";
import { createHash } from "crypto";
import { gzipSync, brotliCompressSync, constants as zlibConstants } from "zlib";
import chokidar from "chokidar";
import { execa } from "execa";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Check if production build is requested
const isProd = process.argv.includes("--prod");

// Paths
const ROOT_DIR = join(__dirname, "..", "..", "..");
const PUBLIC_DIR = join(__dirname, "..", "public");

// Script configurations
const SCRIPTS = [
  {
    name: "attribution",
    version: "v1",
    sourcePath: join(
      ROOT_DIR,
      "packages",
      "attribution-script",
      "dist",
      "attribution-script.umd.js",
    ),
    outputName: "attribution.v1.js",
  },
  {
    name: "widget",
    version: "v1",
    sourcePath: join(ROOT_DIR, "packages", "widget", "dist", "widget.umd.js"),
    outputName: "widget.v1.js",
  },
];

// The app page of the Widget: `dist/page` holds its files at their served
// paths, `app/widget.html` (served at `/app/widget`), its script and style in
// `app/`, and `_headers`.
const APP_PAGE_DIR = join(ROOT_DIR, "packages", "widget", "dist", "page");
const APP_PAGE_HTML = join(APP_PAGE_DIR, "app", "widget.html");

/** Throws when a package output is missing. */
async function assertBuilt(sourcePath: string, name: string): Promise<void> {
  try {
    await stat(sourcePath);
  } catch {
    throw new Error(
      `Source file not found: ${sourcePath}\nMake sure to build the ${name} package first.`,
    );
  }
}

/** Copies the app page to `public/app`, without the files of an older build. */
async function copyPage(): Promise<void> {
  await assertBuilt(APP_PAGE_HTML, "widget");
  await rm(join(PUBLIC_DIR, "app"), { recursive: true, force: true });
  // `_headers` comes with the page: its build knows the API origin. The
  // source maps of a development build stay in the package.
  await cp(APP_PAGE_DIR, PUBLIC_DIR, {
    recursive: true,
    filter: (source) => !source.endsWith(".map"),
  });
  console.log("📄 Copied the app page to public/app and public/_headers");
}

interface BuildStats {
  name: string;
  version: string;
  size: number;
  gzipSize: number;
  brotliSize: number;
  checksum: string;
  outputPath: string;
}

async function calculateChecksum(filePath: string): Promise<string> {
  const content = await readFile(filePath);
  return createHash("sha256").update(content).digest("hex").slice(0, 8);
}

async function formatBytes(bytes: number): Promise<string> {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

async function buildPackages(): Promise<void> {
  console.log(
    `🔨 Building packages with ${isProd ? "production" : "development"} environment...\n`,
  );

  const widgetDir = join(ROOT_DIR, "packages", "widget");
  const attributionDir = join(ROOT_DIR, "packages", "attribution-script");
  // Both builds read VITE_REFREF_API_ENDPOINT from this process or from the
  // `.env` file of their package. The widget scripts build the bundle and the
  // app page.
  const script = isProd ? "build:release" : "build";

  try {
    // Build widget
    console.log(`📦 Building widget package (pnpm ${script})...`);
    await execa("pnpm", [script], {
      cwd: widgetDir,
      stdio: "inherit",
    });
    console.log("✅ Widget package built successfully\n");

    // Build attribution script
    console.log(`📦 Building attribution-script package (pnpm ${script})...`);
    await execa("pnpm", [script], {
      cwd: attributionDir,
      stdio: "inherit",
    });
    console.log("✅ Attribution-script package built successfully\n");
  } catch (error) {
    throw new Error(
      `Failed to build packages: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function copyScript(config: (typeof SCRIPTS)[0]): Promise<BuildStats> {
  const outputPath = join(PUBLIC_DIR, config.outputName);

  await assertBuilt(config.sourcePath, config.name);

  // Copy file
  await copyFile(config.sourcePath, outputPath);

  // Read content for compression stats
  const content = await readFile(outputPath);

  // Get stats
  const stats = await stat(outputPath);
  const checksum = await calculateChecksum(outputPath);

  // Calculate compressed sizes (what users actually download)
  const gzipSize = gzipSync(content, { level: 9 }).length;
  const brotliSize = brotliCompressSync(content, {
    params: {
      [zlibConstants.BROTLI_PARAM_QUALITY]: 11, // Maximum compression
    },
  }).length;

  return {
    name: config.name,
    version: config.version,
    size: stats.size,
    gzipSize,
    brotliSize,
    checksum,
    outputPath,
  };
}

async function copyScripts(scripts: typeof SCRIPTS): Promise<void> {
  // Ensure public directory exists
  await mkdir(PUBLIC_DIR, { recursive: true });

  const results: BuildStats[] = [];
  for (const config of scripts) {
    console.log(`📦 Copying ${config.name}...`);
    const stats = await copyScript(config);
    results.push(stats);
  }

  // Print summary
  console.log("\n✅ Build complete!\n");
  console.log("📊 Build Summary:");
  console.log("─".repeat(90));
  console.log(
    "Script".padEnd(20) +
      "Version".padEnd(10) +
      "Original".padEnd(15) +
      "Gzip".padEnd(15) +
      "Brotli".padEnd(15) +
      "Hash",
  );
  console.log("─".repeat(90));

  for (const result of results) {
    const sizeFormatted = await formatBytes(result.size);
    const gzipFormatted = await formatBytes(result.gzipSize);
    const brotliFormatted = await formatBytes(result.brotliSize);

    // Calculate compression ratios
    const gzipRatio = (
      ((result.size - result.gzipSize) / result.size) *
      100
    ).toFixed(1);
    const brotliRatio = (
      ((result.size - result.brotliSize) / result.size) *
      100
    ).toFixed(1);

    console.log(
      `${result.name.padEnd(20)}${result.version.padEnd(10)}${sizeFormatted.padEnd(15)}${gzipFormatted.padEnd(15)}${brotliFormatted.padEnd(15)}${result.checksum}`,
    );
    console.log(
      `${"".padEnd(40)}(-${gzipRatio}%)${"".padEnd(8)}(-${brotliRatio}%)`,
    );
  }

  console.log("─".repeat(90));
}

async function build() {
  console.log("🚀 Building RefRef assets...\n");

  try {
    // Build packages first (widget with environment-specific config)
    await buildPackages();

    // Copy all scripts
    await copyScripts(SCRIPTS);
    await copyPage();

    console.log(`\n📁 Output directory: ${PUBLIC_DIR}`);
    console.log("▶️  Serve it with `pnpm -F @refref/assets start`\n");
  } catch (error) {
    console.error("❌ Build failed:", error);
    process.exit(1);
  }
}

// Check if watch mode is enabled
const isWatchMode = process.argv.includes("--watch");

if (isWatchMode) {
  console.log("👀 Starting watch mode...\n");

  // Watch the package dist directories, not the bundle files: a package
  // build deletes and writes the bundle again, and a watch on the deleted
  // file ends.
  const watchPaths = SCRIPTS.map((config) => dirname(config.sourcePath));

  // Create watcher. The depth reaches the files of the app page in
  // `dist/page/app`.
  const watcher = chokidar.watch(watchPaths, {
    persistent: true,
    depth: 2,
    ignoreInitial: false, // Copy the existing bundles on startup
  });

  // A widget build writes the files of the app page one by one, so the page
  // is copied once, after the last of them.
  let pageTimer: ReturnType<typeof setTimeout> | undefined;
  const copyPageSoon = () => {
    clearTimeout(pageTimer);
    pageTimer = setTimeout(() => {
      copyPage().catch((error: unknown) => {
        console.error("❌ Copy failed:", error);
      });
    }, 300);
  };

  // Copy only the changed bundle. Watch mode does not build the packages:
  // that build rewrites the watched files and would start the watcher again.
  // A failed copy does not stop the watcher.
  const copyChanged = async (event: string, filePath: string) => {
    if (dirname(resolve(filePath)) === dirname(APP_PAGE_HTML)) {
      copyPageSoon();
      return;
    }
    const config = SCRIPTS.find(
      (script) => script.sourcePath === resolve(filePath),
    );
    if (!config) return;
    console.log(`\n📝 File ${event}: ${filePath}`);
    try {
      await copyScripts([config]);
    } catch (error) {
      console.error("❌ Copy failed:", error);
    }
  };

  watcher.on("add", (filePath) => void copyChanged("added", filePath));
  watcher.on("change", (filePath) => void copyChanged("changed", filePath));

  watcher.on("ready", () => {
    console.log("✅ Watching for file changes...");
    console.log(`📂 Watching: ${watchPaths.join(", ")}\n`);
  });

  watcher.on("error", (error) => {
    console.error("❌ Watcher error:", error);
  });
} else {
  // One-time build
  void build();
}
