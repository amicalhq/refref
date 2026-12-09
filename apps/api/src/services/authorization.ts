import type { FastifyReply, FastifyRequest } from "fastify";
import { environmentMismatch } from "@refref/referral";
import { sendV1ReferralError } from "@refref/utils";

export type ProjectAccess = "allowed" | "not_found" | "environment_mismatch";

/**
 * Check the authenticated Workspace and the key's environment before
 * reading Project data. Another Workspace's Project is
 * `not_found`; the same Workspace's Project of the other environment is
 * `environment_mismatch`.
 */
export async function projectAccess(
  request: FastifyRequest,
  projectId: string,
  programId?: string,
): Promise<ProjectAccess> {
  const apiKey = request.apiKey;
  // A Project outside the key is not found.
  if (!apiKey || apiKey.projectIds?.includes(projectId) === false)
    return "not_found";

  const project = await request.db.query.project.findFirst({
    columns: { environment: true },
    where: (project, { and, eq }) =>
      and(
        eq(project.id, projectId),
        eq(project.workspaceId, apiKey.workspaceId),
      ),
  });
  if (!project) return "not_found";
  if (project.environment !== apiKey.environment) return "environment_mismatch";

  if (programId !== undefined) {
    const program = await request.db.query.program.findFirst({
      columns: { id: true },
      where: (program, { and, eq }) =>
        and(eq(program.id, programId), eq(program.projectId, projectId)),
    });
    if (!program) return "not_found";
  }

  return "allowed";
}

/**
 * Sends the error of a refused `projectAccess` as the `ReferralError` of the
 * same code: `ENVIRONMENT_MISMATCH` or `NOT_FOUND`.
 */
export function sendAccessError(
  request: FastifyRequest,
  reply: FastifyReply,
  access: Exclude<ProjectAccess, "allowed">,
  notFoundMessage: string,
) {
  return sendV1ReferralError(
    reply,
    access === "environment_mismatch" && request.apiKey
      ? {
          code: access,
          message: environmentMismatch(request.apiKey.environment),
        }
      : { code: "not_found", message: notFoundMessage },
  );
}
