import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
// The timeouts allow a loaded machine (a test worker can wait seconds for the
// CPU) and stay below the 30 s test timeout, so a statement that waits for a
// lock fails with its own error.
const options = { connect_timeout: 20, onnotice: () => {} };
// A run whose databases are older than this ended without close(), for
// example when its process was killed.
const staleSeconds = 24 * 60 * 60;
/**
 * How far the clock of the test server can differ from the test clock. The
 * server can run in a VM, some milliseconds behind or ahead, so a test that
 * compares a database time with `Date.now()` allows this much.
 */
export const clockSkew = 1_000;
// An exit handler cannot wait for a query, so it drops the databases of the
// run in a child process that it waits for.
const postgresModule = createRequire(import.meta.url).resolve("postgres");
const dropScript = `const [module, url, ...names] = process.argv.slice(1);
const sql = require(module)(url, { max: 1, onnotice() {} });
Promise.all(names.map((name) =>
  sql\`DROP DATABASE IF EXISTS \${sql(name)} WITH (FORCE)\`,
)).finally(() => sql.end());`;

/** TEST_DATABASE_URL from the environment. */
export function testDatabaseUrl() {
  const value = process.env.TEST_DATABASE_URL;
  if (!value)
    throw new Error(
      "Database tests require TEST_DATABASE_URL: an existing database on a local PostgreSQL server. See packages/coredb/README.md.",
    );
  return value;
}

/** The server of TEST_DATABASE_URL, which must be local. */
function testServer() {
  const url = new URL(testDatabaseUrl());
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    throw new Error("TEST_DATABASE_URL must name a database on localhost.");
  return url;
}

function databaseUrl(server: URL, database: string) {
  const url = new URL(server);
  url.pathname = `/${encodeURIComponent(database)}`;
  return url.href;
}

const exists = async (sql: postgres.Sql, name: string) =>
  (await sql`SELECT 1 FROM pg_database WHERE datname = ${name}`).length > 0;
const drop = (sql: postgres.Sql, name: string) =>
  sql`DROP DATABASE IF EXISTS ${sql(name)} WITH (FORCE)`;

/**
 * The database with the tracked migrations of this checkout. Each migration
 * chain has one, kept between runs; the first run that needs it builds it.
 */
async function template(admin: postgres.Sql, server: URL, base: string) {
  // The migrations that migrate() applies, as drizzle reads them.
  const hash = createHash("sha256");
  for (const migration of readMigrationFiles({ migrationsFolder }))
    hash.update(`${migration.folderMillis}:${migration.hash}\n`);
  const name = `${base}_template_${hash.digest("hex").slice(0, 12)}`;
  // Other processes wait for the lock, then find the template.
  await admin.begin(async (lock) => {
    await lock`SELECT pg_advisory_xact_lock(hashtextextended(${name}, 0))`;
    if (await exists(admin, name)) return;
    // A failed build leaves only this name, which the next build replaces.
    const build = `${name}_build`;
    await drop(admin, build);
    await admin`CREATE DATABASE ${admin(build)}`;
    const sql = postgres(databaseUrl(server, build), { ...options, max: 1 });
    try {
      await migrate(drizzle(sql), { migrationsFolder });
    } finally {
      await sql.end();
    }
    await admin`ALTER DATABASE ${admin(build)} RENAME TO ${admin(name)}`;
    // A session on a template blocks each copy of it.
    await admin`ALTER DATABASE ${admin(name)} WITH ALLOW_CONNECTIONS false`;
  });
  return name;
}

/** Drops the databases of runs that ended more than a day ago without close(). */
async function dropStaleRuns(admin: postgres.Sql, base: string) {
  const prefix = `${base}_run_`;
  const oldest = Date.now() / 1000 - staleSeconds;
  const rows = await admin<
    { datname: string }[]
  >`SELECT datname FROM pg_database WHERE starts_with(datname, ${prefix})`;
  const stale = rows
    .map(({ datname }) => datname)
    .filter(
      (name) =>
        parseInt(name.slice(prefix.length).split("_")[0] ?? "", 36) < oldest,
    );
  // Another run can drop the same database first.
  await Promise.all(
    stale.map((name) => drop(admin, name).catch(() => undefined)),
  );
}

/**
 * Connects to a database of a run by its URL, as `connect` does; another
 * process of the run, such as a test worker, uses it. The caller ends it.
 */
export function connectDatabase(databaseUrl: string) {
  return postgres(databaseUrl, {
    ...options,
    max: 4,
    connection: { statement_timeout: 20_000 },
  });
}

/**
 * Opens a set of disposable databases on the server of TEST_DATABASE_URL.
 * Never reads DATABASE_URL. Each name starts with the database name of
 * TEST_DATABASE_URL and has a random part of its run, so files, packages,
 * and checkouts can run at the same time; close() drops them.
 */
export async function startPostgres() {
  const server = testServer();
  const base = decodeURIComponent(server.pathname.slice(1));
  // Concurrent DROPs share one checkpoint, so close() drops on 8 connections.
  const admin = postgres(server.href, { ...options, max: 8 });
  const clients: postgres.Sql[] = [];
  const created = new Set<string>();
  let migrated: Promise<string> | undefined;
  const run = `${base}_run_${Math.floor(Date.now() / 1000).toString(36)}_${randomBytes(3).toString("hex")}`;
  const physical = (database: string) => {
    const name = `${run}_${database}`;
    // PostgreSQL shortens a longer name without an error.
    if (Buffer.byteLength(name) > 63)
      throw new Error(`Database name ${name} is longer than 63 bytes.`);
    return name;
  };
  const url = (database: string) => databaseUrl(server, physical(database));
  const create = async (database: string, from?: string) => {
    const name = physical(database);
    await admin`CREATE DATABASE ${admin(name)} ${from ? admin`TEMPLATE ${admin(from)}` : admin``}`;
    created.add(name);
    return name;
  };
  try {
    // With fsync on, each DROP DATABASE forces a checkpoint that writes every
    // test database to disk, and the suites time out.
    const [setting] = await admin<{ fsync: string }[]>`SHOW fsync`;
    if (setting?.fsync !== "off")
      throw new Error(
        "The server of TEST_DATABASE_URL has fsync on. Run ALTER SYSTEM SET fsync = off; ALTER SYSTEM SET full_page_writes = off; SELECT pg_reload_conf(); on it. See packages/coredb/README.md.",
      );
    await dropStaleRuns(admin, base);
  } catch (error) {
    await admin.end();
    throw error;
  }
  // A run that exits or gets a signal before close() drops its databases.
  const dropOnExit = () => {
    if (created.size > 0)
      execFileSync(
        process.execPath,
        ["-e", dropScript, postgresModule, server.href, ...created],
        { stdio: "ignore", timeout: 10_000 },
      );
  };
  const exitOnSignal = () => process.exit(1);
  process.once("exit", dropOnExit);
  process.once("SIGINT", exitOnSignal);
  process.once("SIGTERM", exitOnSignal);
  return {
    /** Creates an empty database and returns its server name. */
    createDatabase: (database: string) => create(database),
    /** Creates a database with the tracked migrations and returns its server name. */
    createMigratedDatabase: async (database: string) =>
      create(database, await (migrated ??= template(admin, server, base))),
    url,
    connect(database: string) {
      const sql = connectDatabase(url(database));
      clients.push(sql);
      return sql;
    },
    async close() {
      // DROP ... WITH (FORCE) also ends a connection that end() left open.
      try {
        await Promise.allSettled(
          clients.map((client) => client.end({ timeout: 1 })),
        );
        await Promise.all([...created].map((name) => drop(admin, name)));
      } finally {
        process.off("exit", dropOnExit);
        process.off("SIGINT", exitOnSignal);
        process.off("SIGTERM", exitOnSignal);
        await admin.end();
      }
    },
  };
}

/** Whether the database `name` still exists on the server of TEST_DATABASE_URL. */
export async function databaseRemains(name: string) {
  const admin = postgres(testServer().href, { ...options, max: 1 });
  try {
    return await exists(admin, name);
  } finally {
    await admin.end();
  }
}
