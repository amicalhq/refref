import { createHash } from "node:crypto";
import { schema } from "@refref/coredb";
import { drizzle } from "drizzle-orm/postgres-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  migratedDatabase,
  tableChecksums,
} from "../../coredb/test/tenant-world.js";
import { DEMO_IDS, seedDemoData } from "../src/seed.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let sql: Awaited<ReturnType<typeof migratedDatabase>>;

beforeAll(async () => {
  cluster = await startPostgres();
  sql = await migratedDatabase(cluster, "seed");
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

describe("Configuration seed", () => {
  const options = {
    apiKey: "a".repeat(32),
    clientSecret: "s".repeat(32),
    landingPageUrl: "https://acme.example.test/signup",
  };

  it("creates the demo Project and its Sandbox through the Project setup path, and a repeat writes nothing", async () => {
    const db = drizzle(sql, { schema });
    await seedDemoData(db, options);
    const setup = {
      workspace_id: DEMO_IDS.workspaceId,
      url: "https://acme.example.test",
      version: 1,
      window_days: 90,
      author: "system:seed",
      change_note: "Initial 90-day last eligible touch policy",
    };
    expect(
      await sql`SELECT p.id, p.workspace_id, p.environment, p.live_project_id, p.slug,
        p.url, s.client_secret, v.version, v.window_days, v.author, v.change_note
        FROM project p JOIN project_secret s ON s.project_id = p.id
        JOIN attribution_policy_version v ON v.project_id = p.id
        ORDER BY p.environment`,
    ).toEqual([
      {
        ...setup,
        id: DEMO_IDS.projectId,
        environment: "live",
        live_project_id: null,
        slug: "acme-demo",
        client_secret: options.clientSecret,
      },
      {
        ...setup,
        id: DEMO_IDS.sandboxProjectId,
        environment: "sandbox",
        live_project_id: DEMO_IDS.projectId,
        slug: "acme-demo-sandbox",
        // Derived from the configured secret, so a new seed repeats it.
        client_secret: createHash("sha256")
          .update(`sandbox:${options.clientSecret}`)
          .digest("hex"),
      },
    ]);
    // The demo key is a Live key.
    expect(await sql`SELECT id, config_id FROM apikey`).toEqual([
      { id: DEMO_IDS.apiKeyId, config_id: "live" },
    ]);
    const seeded = await tableChecksums(sql);
    await seedDemoData(db, options);
    for (const changed of [
      { apiKey: "b".repeat(32) },
      { clientSecret: "t".repeat(32) },
    ])
      await expect(
        seedDemoData(db, { ...options, ...changed }),
      ).rejects.toThrow("Existing demo credentials differ");
    expect(await tableChecksums(sql)).toEqual(seeded);
  });

  it("puts the demo Project in an existing Workspace", async () => {
    if (!cluster) throw new Error("No test server");
    const other = await migratedDatabase(cluster, "seed_workspace");
    const db = drizzle(other, { schema });
    await db
      .insert(schema.workspace)
      .values({ id: "ws_existing", name: "Existing", slug: "existing" });
    expect(
      await seedDemoData(db, { ...options, workspaceId: "ws_existing" }),
    ).toMatchObject({ workspaceId: "ws_existing" });
    // No demo Workspace: the Projects and the key belong to the given one.
    expect(await other`SELECT id FROM workspace`).toEqual([
      { id: "ws_existing" },
    ]);
    expect(
      await other`SELECT workspace_id FROM project
        UNION SELECT reference_id FROM apikey`,
    ).toEqual([{ workspace_id: "ws_existing" }]);
  });
});
