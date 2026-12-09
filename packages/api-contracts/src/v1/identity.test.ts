import { describe, expect, it } from "vitest";
import { apiErrorDetails } from "../error";
import {
  captureResponseSchema,
  captureSchema,
  identifyMember,
  identifyResponseSchema,
  identifySchema,
} from "./identity";

const participant = { kind: "individual" as const, externalId: "user_42" };

describe("browser identity contracts", () => {
  it("identifies a handle to a participant, with an optional observation time", () => {
    const body = { projectId: "prj_1", handle: "hdl_browser_7", participant };
    expect(identifySchema.safeParse(body).success).toBe(true);
    expect(
      identifySchema.safeParse({
        ...body,
        observedAt: "2026-09-22T10:00:00.000Z",
      }).success,
    ).toBe(true);
    for (const changes of [
      { handle: " " },
      { observedAt: "yesterday" },
      { reference: "magic-link" },
    ])
      expect(identifySchema.safeParse({ ...body, ...changes }).success).toBe(
        false,
      );
  });
  it("identifies a handle to a reference, and resolves a reference to a participant", () => {
    const reference = { key: "magic-link-digest" };
    const toReference = { projectId: "prj_1", handle: "hdl_7", reference };
    const resolve = { projectId: "prj_1", reference, participant };
    for (const body of [
      toReference,
      { ...toReference, observedAt: "2026-09-22T10:00:00.000Z" },
      {
        ...toReference,
        reference: { ...reference, expiresAt: "2026-09-23T10:00:00.000Z" },
      },
      resolve,
    ])
      expect(identifySchema.safeParse(body).success).toBe(true);
    for (const body of [
      // A resolve has no handle time, and a reference has only its key.
      { ...resolve, observedAt: "2026-09-22T10:00:00.000Z" },
      { ...toReference, reference: { key: " " } },
      { ...toReference, reference: { key: "a".repeat(513) } },
      { ...toReference, reference: { ...reference, resolvedAt: "x" } },
      { ...toReference, participant },
      { projectId: "prj_1", reference },
    ])
      expect(identifySchema.safeParse(body).success).toBe(false);
  });
  it("reports the fields of the form that the keys of a body select", () => {
    const paths = (body: unknown) => {
      const result = identifyMember(body).safeParse(body);
      return result.error && apiErrorDetails(result.error).map((i) => i.path);
    };
    expect(paths({ projectId: "prj_1", handle: "hdl_7" })).toEqual([
      "participant",
    ]);
    expect(paths({ projectId: "prj_1", reference: { key: "k" } })).toEqual([
      "participant",
    ]);
    expect(
      paths({ projectId: "prj_1", handle: "hdl_7", reference: { key: " " } }),
    ).toEqual(["reference.key"]);
  });
  it("answers each form with its own fields", () => {
    const identification = {
      success: true,
      identificationId: "idn_1",
      handle: "hdl_7",
      identifiedAt: "2026-09-22T10:00:00.000Z",
    };
    const reference = {
      key: "magic-link-digest",
      expiresAt: "2026-09-23T10:00:00.000Z",
      resolvedAt: null,
    };
    for (const body of [
      { ...identification, participantId: "par_1" },
      { ...identification, reference },
      {
        success: true,
        reference: { ...reference, resolvedAt: "2026-09-22T11:00:00.000Z" },
        participantId: "par_1",
      },
    ])
      expect(identifyResponseSchema.parse(body)).toEqual(body);
  });
  it("exchanges a handoff with or without the browser's handle", () => {
    expect(captureSchema.safeParse({ handoffToken: "a.b.c" }).success).toBe(
      true,
    );
    expect(
      captureSchema.safeParse({ handoffToken: "a.b.c", handle: "hdl_1" })
        .success,
    ).toBe(true);
    for (const body of [
      {},
      { handoffToken: "" },
      { handoffToken: "a.b.c", projectId: "prj_1" },
    ])
      expect(captureSchema.safeParse(body).success).toBe(false);
  });
  it("answers with the handle, and with the app of a Project that names one", () => {
    const app = {
      playPackageName: "com.acme.app",
      appStoreId: null,
      androidRedirect: true,
      iosInterstitial: false,
      brand: {
        name: "Acme",
        logoUrl: null,
        logoDarkUrl: null,
        iconUrl: "https://cdn.acme.test/icon.png",
        color: "#112233",
      },
      showBranding: true,
    };
    for (const body of [{ handle: "hdl_1" }, { handle: "hdl_1", app }])
      expect(captureResponseSchema.parse(body)).toEqual(body);
    for (const changes of [
      { androidRedirect: undefined },
      { brand: { ...app.brand, color: "red" } },
      { showBranding: "yes" },
    ])
      expect(
        captureResponseSchema.safeParse({
          handle: "hdl_1",
          app: { ...app, ...changes },
        }).success,
      ).toBe(false);
  });
});
