import { randomUUID } from "node:crypto";
import { captureSchema, type CaptureInput } from "@refref/api-contracts/v1";
import { schema } from "@refref/coredb";
import { referralIdentifierSchema } from "@refref/types";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { findHandle, lockHandle } from "./identify.js";
import { lockCodeOwners } from "./participants.js";
import { projectBrandColumns } from "./project-brand.js";
import {
  enrollmentContains,
  programActiveAt,
  programLandingPage,
  serverNow,
} from "./programs.js";
import {
  credentialOperation,
  fail,
  operation,
  type Principal,
  type Transaction,
} from "./service.js";
import { showsBranding } from "./widget.js";
import {
  handoffProject,
  projectSigningSecrets,
  signHandoff,
  tokenDigest,
  verifyHandoff,
} from "./tokens.js";

const id = referralIdentifierSchema;
const touchInput = z.strictObject({
  projectId: id,
  refCode: id,
  sourceKey: id.optional(),
  // The vanity link of the arrival, for its click count. It must name
  // the code (touch_referral_link_fk).
  referralLinkId: id.optional(),
});

/** Call only on a real arrival. A stable source key retries the original
 * arrival. Only a new arrival returns `landingPageUrl`. */
export const createTouch = (principal: Principal, input: unknown) =>
  operation(touchInput, principal, input, async (tx, body) => {
    const sourceKey = body.sourceKey ?? randomUUID();
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`capture:${body.projectId}:${sourceKey}`}, 0))`,
    );
    const [code] = await tx
      .select()
      .from(schema.referralCode)
      .where(
        and(
          eq(schema.referralCode.projectId, body.projectId),
          eq(schema.referralCode.code, body.refCode),
        ),
      );
    if (!code) fail("not_found", "Referral code not found.");
    const secrets = await projectSigningSecrets(tx, body.projectId);
    const [previous] = await tx
      .select()
      .from(schema.touch)
      .where(
        and(
          eq(schema.touch.projectId, body.projectId),
          eq(schema.touch.sourceKey, sourceKey),
        ),
      );
    if (previous) {
      if (previous.refCodeId !== code.id)
        fail(
          "conflict",
          "Arrival key already identifies another referral code.",
        );
      // A retry returns the stored result and does not check eligibility again.
      for (const secret of secrets) {
        const handoffToken = await signHandoff(secret, previous);
        if (tokenDigest(handoffToken) === previous.handoffDigest)
          return {
            touchId: previous.id,
            occurredAt: previous.occurredAt.toISOString(),
            handoffToken,
            enrollmentId: previous.enrollmentId,
            programId: previous.programId,
          };
      }
      fail(
        "invalid",
        "The original arrival signing key is no longer available.",
      );
    }
    // The code-owner lock keeps the enrollment interval stable against a
    // concurrent enrollment start or end until the touch commits.
    await lockCodeOwners(tx, body.projectId, [code.participantId]);
    const occurredAt = await serverNow(tx);
    // A code belongs to one referral Program; the touch records
    // the enrollment of the owner in that Program that contains the arrival.
    const [found] = await tx
      .select({ enrollment: schema.programEnrollment, program: schema.program })
      .from(schema.programEnrollment)
      .innerJoin(
        schema.program,
        and(
          eq(schema.program.projectId, schema.programEnrollment.projectId),
          eq(schema.program.id, schema.programEnrollment.programId),
        ),
      )
      .where(
        and(
          eq(schema.programEnrollment.projectId, body.projectId),
          eq(schema.programEnrollment.participantId, code.participantId),
          eq(schema.programEnrollment.programId, code.programId),
          enrollmentContains(occurredAt),
        ),
      )
      .for("share", { of: schema.program });
    if (!found)
      fail(
        "invalid",
        "The code owner has no enrollment in the code's Program at this arrival.",
      );
    const { enrollment, program } = found;
    if (!programActiveAt(program, occurredAt))
      fail("invalid", "The Program is not active at this arrival.");
    const landingPageUrl = programLandingPage(program);
    if (!landingPageUrl)
      fail("invalid", "The Program has no HTTP(S) landing page.");
    const touch = { id: randomUUID(), projectId: body.projectId, occurredAt };
    const secret = secrets[0];
    if (!secret) throw new Error("Project signing secret is missing");
    const handoffToken = await signHandoff(secret, touch);
    // A click is created without a handle; the handoff exchange attaches it
    // to the browser's handle.
    await tx.insert(schema.touch).values({
      ...touch,
      kind: "click",
      refCodeId: code.id,
      enrollmentId: enrollment.id,
      participantId: enrollment.participantId,
      programId: enrollment.programId,
      sourceKey,
      receivedAt: occurredAt,
      handoffDigest: tokenDigest(handoffToken),
      referralLinkId: body.referralLinkId ?? null,
    });
    return {
      touchId: touch.id,
      occurredAt: occurredAt.toISOString(),
      handoffToken,
      enrollmentId: enrollment.id,
      programId: enrollment.programId,
      landingPageUrl,
    };
  });

/**
 * Exchanges the handoff of a click for the handle of the browser: the landing
 * script sends the handoff and the handle that the browser holds, if any. The
 * handoff is the credential, and its Project is the Project of the touch. Lock
 * rule R5: the touch row, then the handle that the exchange changes. A click is
 * attached once:
 *
 * - An attached click returns the open handle that the browser holds, or the
 *   handle of the click (`recovers`).
 * - An open handle that the browser holds takes the click.
 * - A closed handle (identified) is replaced by a new handle that records
 *   it in `replacesHandleId`.
 * - With no handle, or an unknown handle or one of another Project, a new
 *   handle takes the click.
 *
 * The result also has the touch, for the Project and the Program of the
 * click.
 */
async function attachClick(tx: Transaction, input: CaptureInput) {
  const claimed = handoffProject(input.handoffToken);
  const [touch] = claimed
    ? await tx
        .select()
        .from(schema.touch)
        .where(
          and(
            eq(schema.touch.projectId, claimed),
            eq(schema.touch.handoffDigest, tokenDigest(input.handoffToken)),
          ),
        )
        .for("update")
    : [];
  if (!touch)
    fail("invalid", "Handoff does not identify a server-observed touch.");
  const { projectId } = touch;
  const claims = await verifyHandoff(tx, projectId, input.handoffToken);
  if (
    claims.sub !== touch.id ||
    claims.occurredAt !== touch.occurredAt.toISOString()
  )
    fail("invalid", "Handoff claims do not match the immutable touch.");
  if (touch.handleId) {
    const held = input.handle
      ? await findHandle(tx, projectId, input.handle)
      : undefined;
    // The browser keeps its own open handle; the click stays where it is.
    if (held && (held.open || held.id === touch.handleId))
      return { handle: held.id, touch };
    if (
      await recovers(tx, projectId, touch.handleId, touch.attachedAt, held?.id)
    )
      return { handle: touch.handleId, touch };
    fail("invalid", "The handoff was already exchanged.");
  }
  const held = input.handle
    ? await lockHandle(tx, projectId, input.handle)
    : undefined;
  const handle =
    held && !held.identification
      ? held.id
      : await newHandle(tx, projectId, held?.id);
  await tx
    .update(schema.touch)
    .set({ handleId: handle, attachedAt: sql`now()` })
    .where(
      and(eq(schema.touch.projectId, projectId), eq(schema.touch.id, touch.id)),
    );
  return { handle, touch };
}

/** How long after its attach any holder of the handoff gets the click's handle. */
const recoveryMs = 60_000;

/**
 * Lost-response recovery: a browser that holds no open handle
 * retries an exchange whose response it lost. The handle ID is the only
 * credential that attaches clicks, so a replayed handoff gets the open handle
 * of its click only from the browser whose closed handle that handle
 * replaced, or within `recoveryMs` of the attach. A replay after that gets
 * `invalid`, and the click stays on its handle.
 */
async function recovers(
  tx: Transaction,
  projectId: string,
  handleId: string,
  attachedAt: Date | null,
  heldId: string | undefined,
) {
  const own = await findHandle(tx, projectId, handleId);
  if (!own?.open) return false;
  if (heldId !== undefined && own.replacesHandleId === heldId) return true;
  return attachedAt !== null && Date.now() - attachedAt.getTime() <= recoveryMs;
}

async function newHandle(
  tx: Transaction,
  projectId: string,
  replacesHandleId: string | undefined,
) {
  const [created] = await tx
    .insert(schema.handle)
    .values({ projectId, kind: "browser", replacesHandleId })
    .returning({ id: schema.handle.id });
  if (!created) throw new Error("Handle insert returned no row.");
  return created.id;
}

/**
 * The app settings of the Project for the landing script, or
 * undefined when both store redirects are off: the script then does nothing.
 * A switch needs its store's identifier (`project_android_redirect_check`,
 * `project_ios_interstitial_check`). The brand and the badge are those of the
 * Widget, for the Program of the click. All of it is public, as in the Widget.
 */
async function captureApp(
  tx: Transaction,
  touch: { projectId: string; programId: string },
) {
  const [row] = await tx
    .select({
      // Only the badge switch of the Program's config.
      showBadge: sql<
        boolean | null
      >`(${schema.program.config} #>> '{widgetConfig,showBadge}')::boolean`,
      playPackageName: schema.project.playPackageName,
      appStoreId: schema.project.appStoreId,
      androidRedirect: schema.project.androidRedirect,
      iosInterstitial: schema.project.iosInterstitial,
      brand: { name: schema.project.name, ...projectBrandColumns },
    })
    .from(schema.project)
    .innerJoin(
      schema.program,
      and(
        eq(schema.program.projectId, schema.project.id),
        eq(schema.program.id, touch.programId),
      ),
    )
    .where(eq(schema.project.id, touch.projectId));
  if (!row || (!row.androidRedirect && !row.iosInterstitial)) return undefined;
  const { showBadge, ...app } = row;
  return { ...app, showBranding: showsBranding(showBadge) };
}

/**
 * `POST /v1/capture`: the handoff is the credential. The
 * response has `app` when a store redirect of the Project is on.
 */
export const captureHandle = (input: unknown) =>
  credentialOperation(captureSchema, input, async (tx, body) => {
    const { handle, touch } = await attachClick(tx, body);
    const app = await captureApp(tx, touch);
    return app ? { handle, app } : { handle };
  });
