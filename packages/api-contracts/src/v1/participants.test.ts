import { describe, expect, it } from "vitest";
import {
  createReferralCodeSchema,
  createReferralLinkSchema,
  endEnrollmentSchema,
  enrollParticipantSchema,
} from "./enrollments";
import {
  actorRefSchema,
  participantRefSchema,
  rekeyParticipantSchema,
} from "./participants";

const participant = { kind: "individual", externalId: "42" };

describe("participant references", () => {
  it("key a participant on its kind and its case-sensitive external ID", () => {
    for (const kind of ["individual", "group"])
      expect(participantRefSchema.parse({ ...participant, kind })).toEqual({
        ...participant,
        kind,
      });
    expect(
      participantRefSchema.parse({ ...participant, externalId: " Org:/42 " })
        .externalId,
    ).toBe(" Org:/42 ");
    for (const value of [
      { ...participant, kind: "account" },
      { ...participant, kind: "business" },
      { ...participant, externalId: "" },
      { ...participant, externalId: "   " },
      { kind: "group" },
      { externalId: "42" },
      { ...participant, name: "Alice" },
    ])
      expect(participantRefSchema.safeParse(value).success).toBe(false);
  });

  it("accept only an individual actor", () => {
    expect(actorRefSchema.parse(participant)).toEqual(participant);
    expect(
      actorRefSchema.safeParse({ ...participant, kind: "group" }).success,
    ).toBe(false);
  });

  it("rename a participant to a new external ID of the same kind", () => {
    const rekey = { projectId: "p", participant, newExternalId: "uuid-42" };
    expect(rekeyParticipantSchema.parse(rekey)).toEqual(rekey);
    for (const value of [
      { ...rekey, newExternalId: "" },
      { ...rekey, newExternalId: "   " },
      // The kind cannot change, and only the tenant's IDs name the participant.
      { ...rekey, newKind: "group" },
      { ...rekey, participantId: "ptc_1" },
      { projectId: "p", participant },
    ])
      expect(rekeyParticipantSchema.safeParse(value).success).toBe(false);
  });
});

describe("enrollment, code, and link contracts", () => {
  it("name the participant by kind and external ID, not by a RefRef ID", () => {
    const enroll = { projectId: "p", participant, programId: "program" };
    expect(enrollParticipantSchema.safeParse(enroll).success).toBe(true);
    expect(
      createReferralCodeSchema.safeParse({
        projectId: "p",
        participant,
        programId: "program",
      }).success,
    ).toBe(true);
    const link = {
      projectId: "p",
      participant,
      programId: "program",
      slug: "alice-42",
    };
    expect(createReferralLinkSchema.safeParse(link).success).toBe(true);
    for (const [schema, input] of [
      [
        enrollParticipantSchema,
        { projectId: "p", referrerId: "r", programId: "program" },
      ],
      [
        enrollParticipantSchema,
        { projectId: "p", participantId: "ptc", programId: "program" },
      ],
      [createReferralCodeSchema, { projectId: "p", referrerId: "r" }],
      [
        createReferralLinkSchema,
        { projectId: "p", refCodeId: "rco", slug: "alice-42" },
      ],
      [createReferralLinkSchema, { ...link, slug: "Alice 42" }],
      [enrollParticipantSchema, { participant, programId: "program" }],
    ] as const)
      expect(schema.safeParse(input).success).toBe(false);
  });

  it("end an enrollment by its ID", () => {
    expect(
      endEnrollmentSchema.safeParse({ projectId: "p", enrollmentId: "enr" })
        .success,
    ).toBe(true);
    expect(
      endEnrollmentSchema.safeParse({
        projectId: "p",
        enrollmentId: "enr",
        participant,
      }).success,
    ).toBe(false);
  });
});
