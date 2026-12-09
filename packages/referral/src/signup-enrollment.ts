import { schema } from "@refref/coredb";
import { and, eq } from "drizzle-orm";
import {
  enrollWhereNeverEnrolled,
  programActiveAt,
  serverNow,
} from "./programs.js";
import type { Transaction } from "./service.js";

/**
 * Enrollment at sign-up. At the identity moment of a
 * participant, enrolls it, with its code, in each active `referral` Program
 * of the Project whose switch is on (`config.enrollAtSignup` is not false),
 * where it was never enrolled (`enrollWhereNeverEnrolled`). The caller holds
 * the party lock and no other lock: this takes the Program write lock of
 * the same participant, so a retry, a concurrent identification, or a Widget
 * init makes one enrollment in each Program.
 */
export async function enrollAtSignup(
  tx: Transaction,
  projectId: string,
  participantId: string,
) {
  const [programs, now] = await Promise.all([
    tx
      .select()
      .from(schema.program)
      .where(
        and(
          eq(schema.program.projectId, projectId),
          eq(schema.program.kind, "referral"),
        ),
      )
      .orderBy(schema.program.id),
    serverNow(tx),
  ]);
  await enrollWhereNeverEnrolled(
    tx,
    projectId,
    participantId,
    programs
      .filter(
        (program) =>
          program.config?.enrollAtSignup !== false &&
          programActiveAt(program, now),
      )
      .map((program) => program.id),
  );
}
