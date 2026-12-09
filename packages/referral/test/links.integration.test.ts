import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  createWorkspaceProject,
  migratedDatabase,
} from "../../coredb/test/tenant-world.js";
import { createTouch } from "../src/capture.js";
import { arrivalDestination } from "../src/link-destinations.js";
import { listLinks, updateLink } from "../src/links.js";
import { createReferralLinkForCode } from "../src/programs.js";
import type { Principal, ReferralError } from "../src/service.js";

// Vanity links, their destinations, and their clicks. The fixture inserts
// the referrer rows directly.

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let client: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let sequence = 0;

beforeAll(async () => {
  cluster = await startPostgres();
  client = await migratedDatabase(cluster, "links");
  db = drizzle(client, { schema });
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

const run = <A>(operation: Effect.Effect<A, ReferralError, Database>) =>
  Effect.runPromise(operation.pipe(Effect.provideService(Database, db)));
const failure = <A>(operation: Effect.Effect<A, ReferralError, Database>) =>
  Effect.runPromise(
    operation.pipe(Effect.flip, Effect.provideService(Database, db)),
  );

/** A referrer of the Project, enrolled in `programId`, with its code. */
async function referrerIn(projectId: string, programId: string, key: string) {
  const [participant] = await db
    .insert(schema.participant)
    .values({
      projectId,
      kind: "individual",
      externalId: key,
      provenance: { principal: "system:seed", operation: "links-test" },
    })
    .returning({ id: schema.participant.id });
  if (!participant) throw new Error("Missing fixture participant");
  await db.insert(schema.programEnrollment).values({
    projectId,
    participantId: participant.id,
    programId,
    startsAt: new Date(Date.now() - 60_000),
  });
  const [code] = await db
    .insert(schema.referralCode)
    .values({
      projectId,
      code: `${key}-code`,
      participantId: participant.id,
      programId,
      programKind: "referral",
    })
    .returning();
  if (!code) throw new Error("Missing fixture code");
  return { code, participantId: participant.id };
}

/** A tenant with one referrer in its Program. */
async function fixture() {
  const key = `links-${++sequence}`;
  const tenant = await createWorkspaceProject(client, key, `${key}-secret`);
  const operator: Principal = {
    workspaceId: tenant.workspaceId,
    kind: "user",
    id: `${key}-operator`,
  };
  const website = `https://${key}.example.test`;
  const referrer = await referrerIn(
    tenant.projectId,
    tenant.programId,
    `${key}-a`,
  );
  return { ...tenant, key, operator, website, referrer };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

/** A vanity link of a code, made in the Console. */
const createLink = (
  f: Fixture,
  refCodeId: string,
  slug: string,
  projectId = f.projectId,
) => run(createReferralLinkForCode(f.operator, { projectId, refCodeId, slug }));

/** An accepted arrival through the code, or through one of its links. */
const arrive = (f: Fixture, referralLinkId?: string) =>
  run(
    createTouch(
      { workspaceId: f.workspaceId, kind: "system", id: "redirect" },
      {
        projectId: f.projectId,
        refCode: f.referrer.code.code,
        ...(referralLinkId ? { referralLinkId } : {}),
      },
    ),
  );

describe("Console links", () => {
  it("lists the links of the Project with clicks, and edits one", async () => {
    const f = await fixture();
    const link = await createLink(f, f.referrer.code.id, "share-link");
    await arrive(f, link.reflinkId);
    const [row] = await run(listLinks(f.operator, { projectId: f.projectId }));
    expect(row).toMatchObject({
      id: link.reflinkId,
      slug: "share-link",
      refCode: f.referrer.code.code,
      programId: f.programId,
      participantId: f.referrer.participantId,
      clicks: 1,
    });
    expect(
      await run(
        updateLink(f.operator, {
          projectId: f.projectId,
          linkId: link.reflinkId,
          destinationUrl: `${f.website}/welcome`,
        }),
      ),
    ).toMatchObject({ destinationUrl: `${f.website}/welcome`, clicks: 1 });
    expect(
      await failure(
        updateLink(f.operator, {
          projectId: f.projectId,
          linkId: link.reflinkId,
          destinationUrl: "https://evil.example.test/",
        }),
      ),
    ).toMatchObject({ code: "invalid" });
  });

  it("makes a taken slug a conflict, also on an edit", async () => {
    const f = await fixture();
    const other = await referrerIn(f.projectId, f.programId, `${f.key}-b`);
    await createLink(f, other.code.id, "taken");
    expect(
      await failure(
        createReferralLinkForCode(f.operator, {
          projectId: f.projectId,
          refCodeId: f.referrer.code.id,
          slug: "taken",
        }),
      ),
    ).toMatchObject({ code: "conflict" });
    const mine = await createLink(f, f.referrer.code.id, "mine");
    expect(
      await failure(
        updateLink(f.operator, {
          projectId: f.projectId,
          linkId: mine.reflinkId,
          slug: "taken",
        }),
      ),
    ).toMatchObject({ code: "conflict", details: [{ path: "slug" }] });
  });

  it("checks the destination of a new Console link", async () => {
    const f = await fixture();
    expect(
      await run(
        createReferralLinkForCode(f.operator, {
          projectId: f.projectId,
          refCodeId: f.referrer.code.id,
          slug: "with-page",
          destinationUrl: `${f.website}/p`,
        }),
      ),
    ).toMatchObject({ slug: "with-page", destinationUrl: `${f.website}/p` });
    expect(
      await failure(
        createReferralLinkForCode(f.operator, {
          projectId: f.projectId,
          refCodeId: f.referrer.code.id,
          slug: "bad-page",
          destinationUrl: "https://evil.example.test/",
        }),
      ),
    ).toMatchObject({ code: "invalid" });
  });

  it("finds no link of another Workspace's Project", async () => {
    const f = await fixture();
    const g = await fixture();
    const link = await run(
      createReferralLinkForCode(g.operator, {
        projectId: g.projectId,
        refCodeId: g.referrer.code.id,
        slug: "other-tenant",
      }),
    );
    expect(
      await failure(
        updateLink(f.operator, {
          projectId: g.projectId,
          linkId: link.reflinkId,
          slug: "hijack",
        }),
      ),
    ).toMatchObject({ code: "not_found" });
    expect(
      await failure(
        updateLink(f.operator, {
          projectId: f.projectId,
          linkId: link.reflinkId,
          slug: "hijack",
        }),
      ),
    ).toMatchObject({ code: "not_found" });
    expect(
      await run(listLinks(f.operator, { projectId: f.projectId })),
    ).toEqual([]);
  });
});

describe("arrivals through links", () => {
  it("refuses a touch that names a link of another code", async () => {
    const f = await fixture();
    const other = await referrerIn(f.projectId, f.programId, `${f.key}-b`);
    const link = await createLink(f, other.code.id, "theirs");
    expect(
      await failure(
        createTouch(
          { workspaceId: f.workspaceId, kind: "system", id: "redirect" },
          {
            projectId: f.projectId,
            refCode: f.referrer.code.code,
            referralLinkId: link.reflinkId,
          },
        ),
      ),
    ).toMatchObject({ code: "invalid" });
  });

  it("chooses the first candidate page of the Project", async () => {
    const f = await fixture();
    const pick = (candidates: (string | null | undefined)[]) =>
      arrivalDestination(db, f.projectId, f.programId, candidates);
    expect(await pick([undefined, null])).toBeNull();
    expect(await pick([`${f.website}/a`, `${f.website}/b`])).toBe(
      `${f.website}/a`,
    );
    expect(await pick(["https://evil.example.test/", `${f.website}/b`])).toBe(
      `${f.website}/b`,
    );
    expect(await pick(["//evil.example.test/"])).toBeNull();
  });
});
