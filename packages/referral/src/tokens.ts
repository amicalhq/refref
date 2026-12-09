import { createHash } from "node:crypto";
import { schema } from "@refref/coredb";
import { referralIdentifierSchema } from "@refref/types";
import { asc, eq } from "drizzle-orm";
import { decodeJwt, jwtVerify, SignJWT, type JWTPayload } from "jose";
import { z } from "zod";
import { fail, parse, type Transaction } from "./service.js";

const id = referralIdentifierSchema;
const instant = z.iso.datetime({ offset: true });
const lifetimeSeconds = 15 * 60;
const registeredClaims = {
  iss: id,
  aud: id,
  jti: id,
  iat: z.number().int().nonnegative(),
  exp: z.number().int().positive(),
};
const handoffClaims = z.strictObject({
  ...registeredClaims,
  iss: z.literal("refref"),
  aud: z.literal("refref-project-capture"),
  sub: id,
  projectId: id,
  occurredAt: instant,
});
export const tokenDigest = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export async function projectSigningSecrets(
  tx: Transaction,
  projectId: string,
) {
  const rows = await tx
    .select({ secret: schema.projectSecrets.clientSecret })
    .from(schema.projectSecrets)
    .where(eq(schema.projectSecrets.projectId, projectId))
    .orderBy(asc(schema.projectSecrets.id));
  if (!rows.length) fail("invalid", "Project has no signing secret.");
  return rows.map((row) => row.secret);
}

/** The verified payload, or undefined when no Project key verifies the token. */
async function verifyToken(
  token: string,
  secrets: string[],
  typ: string,
  issuer: string,
  audience: string,
): Promise<JWTPayload | undefined> {
  for (const secret of secrets) {
    try {
      const result = await jwtVerify(token, new TextEncoder().encode(secret), {
        algorithms: ["HS256"],
        typ,
        issuer,
        audience,
        requiredClaims: ["iss", "aud", "jti", "iat", "exp"],
        maxTokenAge: lifetimeSeconds,
      });
      if (
        result.payload.iat === undefined ||
        result.payload.exp === undefined ||
        result.payload.exp <= result.payload.iat ||
        result.payload.exp - result.payload.iat > lifetimeSeconds
      )
        continue;
      return result.payload;
    } catch {
      // A Project can retain more than one key during secret rotation.
    }
  }
  return undefined;
}

export function signHandoff(
  secret: string,
  touch: { id: string; projectId: string; occurredAt: Date },
) {
  const issuedAt = Math.floor(touch.occurredAt.getTime() / 1000);
  return new SignJWT({
    projectId: touch.projectId,
    occurredAt: touch.occurredAt.toISOString(),
  })
    .setProtectedHeader({ alg: "HS256", typ: "refref-handoff+jwt" })
    .setIssuer("refref")
    .setAudience("refref-project-capture")
    .setSubject(touch.id)
    .setJti(touch.id)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + lifetimeSeconds)
    .sign(new TextEncoder().encode(secret));
}

export async function verifyHandoff(
  tx: Transaction,
  projectId: string,
  token: string,
) {
  const payload = await verifyToken(
    token,
    await projectSigningSecrets(tx, projectId),
    "refref-handoff+jwt",
    "refref",
    "refref-project-capture",
  );
  if (!payload) fail("invalid", "Invalid or expired authorization token.");
  const claims = parse(handoffClaims, payload);
  if (claims.projectId !== projectId)
    fail("invalid", "Handoff belongs to another Project.");
  return claims;
}

/**
 * The Project that a handoff names, before verification. Capture reads it to
 * find the touch of the handoff, then verifies the handoff with the keys of
 * that Project. Undefined when the token is not a JWT with a Project claim.
 */
export function handoffProject(token: string) {
  try {
    return id.safeParse(decodeJwt(token).projectId).data;
  } catch {
    return undefined;
  }
}
