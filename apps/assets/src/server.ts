/**
 * A small static server for the files that `scripts/build.ts` writes to
 * `public/`, for local development and containers. It serves the bundles
 * and their aliases with CORS, the app page of the Widget at `/app/widget`,
 * and the response headers of `public/_headers`. Node runs this file
 * directly: `node src/server.ts`.
 */
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { basename, extname, join, normalize, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";

const publicDir = resolve(import.meta.dirname, "..", "public");
const port = Number(process.env.PORT ?? 3005);
const host = process.env.HOST ?? "0.0.0.0";

/** The paths that serve another file. */
const aliases: Record<string, string> = {
  "/attribution.js": "/attribution.v1.js",
  "/attribution.latest.js": "/attribution.v1.js",
  "/scripts/attribution.js": "/attribution.v1.js",
  "/widget.js": "/widget.v1.js",
  "/widget.latest.js": "/widget.v1.js",
  "/scripts/widget.js": "/widget.v1.js",
  "/app/widget": "/app/widget.html",
};

const contentTypes: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

type HeaderRule = { pattern: RegExp; headers: Record<string, string> };

/**
 * The rules of `public/_headers`. Each line without indent is a path
 * pattern, where `*` matches any text; each indented `Name: value` line below
 * it is a header of the paths that match.
 */
function parseHeaderRules(text: string) {
  const rules: HeaderRule[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) {
      const pattern = line
        .trim()
        .split("*")
        .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join(".*");
      rules.push({ pattern: new RegExp(`^${pattern}$`), headers: {} });
      continue;
    }
    const rule = rules.at(-1);
    const colon = line.indexOf(":");
    if (rule && colon > 0)
      rule.headers[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  return rules;
}

let headerRules: { mtimeMs: number; rules: HeaderRule[] } | undefined;

/**
 * The headers of `public/_headers` for `path`. The file is parsed again only
 * after a build changes it.
 */
async function headersFor(path: string) {
  const file = join(publicDir, "_headers");
  const info = await stat(file).catch(() => undefined);
  if (!info) return {};
  if (headerRules?.mtimeMs !== info.mtimeMs)
    headerRules = {
      mtimeMs: info.mtimeMs,
      rules: parseHeaderRules(await readFile(file, "utf8")),
    };
  const headers: Record<string, string> = {};
  for (const rule of headerRules.rules)
    if (rule.pattern.test(path)) Object.assign(headers, rule.headers);
  return headers;
}

/** The file of a request path in `public/`, or undefined outside it. */
function fileOf(path: string) {
  const target = aliases[path] ?? path;
  const file = normalize(join(publicDir, target));
  const name = basename(file);
  // Build files such as `_headers` and dot files are not served.
  if (!file.startsWith(publicDir + sep) || /^[._]/.test(name)) return undefined;
  return file;
}

async function handle(request: IncomingMessage, response: ServerResponse) {
  // The files are public, so every origin may load them.
  response.setHeader("Access-Control-Allow-Origin", "*");
  if (request.method === "OPTIONS") {
    response.writeHead(204, { "Access-Control-Allow-Methods": "GET, HEAD" });
    response.end();
    return;
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD, OPTIONS" });
    response.end();
    return;
  }
  let path: string;
  try {
    path = decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }
  const file = fileOf(path);
  const info = file ? await stat(file).catch(() => undefined) : undefined;
  if (!file || !info?.isFile()) {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
    return;
  }
  const modified = info.mtime.toUTCString();
  const headers = {
    ...(await headersFor(path)),
    "Content-Type": contentTypes[extname(file)] ?? "application/octet-stream",
    // A bundle keeps its name across builds, so the browser checks it again
    // at each load.
    "Cache-Control": "no-cache",
    "Last-Modified": modified,
  };
  if (request.headers["if-modified-since"] === modified) {
    response.writeHead(304, headers).end();
    return;
  }
  response.writeHead(200, { ...headers, "Content-Length": info.size });
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  await pipeline(createReadStream(file), response);
}

createServer((request, response) => {
  handle(request, response).catch((error: unknown) => {
    console.error(error);
    if (!response.headersSent) response.writeHead(500);
    response.end();
  });
}).listen(port, host, () => {
  console.log(`RefRef assets: http://localhost:${port} (from ${publicDir})`);
});
