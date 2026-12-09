import { defaultWidgetConfig } from "@refref/types";
import { describe, expect, it } from "vitest";
import { jwtPayloadSchema, widgetInitResponseSchema } from "./widget";

const link = {
  refCodeId: "code",
  refCode: "abc1234",
  url: "https://r.example/abc1234",
};
const enrolled = {
  widgetConfig: defaultWidgetConfig,
  brand: {
    name: "Acme",
    logoUrl: null,
    logoDarkUrl: null,
    iconUrl: null,
    color: "#0e7490",
  },
  status: "enrolled",
  projectId: "project",
  participantId: "participant",
  referralLinks: [link],
  enrollmentId: "enrollment",
  programId: "program",
  showBranding: true,
  offer: { referrer: [], referee: [] },
  latestRewardAt: null,
};
const payload = {
  sub: "org_a",
  participantKind: "group",
  programId: "program",
  aud: "refref-widget",
  scope: "widget:read",
  iat: 1_000,
  exp: 1_900,
};

describe("Widget init contracts", () => {
  it("drop an unknown response field on the root and on a link", () => {
    expect(
      widgetInitResponseSchema.parse({
        ...enrolled,
        extra: 1,
        referralLinks: [{ ...link, extra: 1 }],
      }),
    ).toEqual(enrolled);
  });

  it("give a participant that is not enrolled no link", () => {
    const notEnrolled = {
      status: "not_enrolled",
      projectId: "project",
      participantId: "participant",
      referralLinks: [],
      history: null,
    };
    expect(widgetInitResponseSchema.parse(notEnrolled)).toEqual(notEnrolled);
    expect(
      widgetInitResponseSchema.safeParse({
        ...notEnrolled,
        referralLinks: [link],
      }).success,
    ).toBe(false);
  });

  it("need the Program, and refuse a token that ends before it starts", () => {
    expect(jwtPayloadSchema.safeParse(payload).success).toBe(true);
    const { programId: _program, ...programless } = payload;
    for (const claims of [
      programless,
      { ...payload, programId: "" },
      { ...payload, programId: "   " },
      { ...payload, exp: payload.iat },
      { ...payload, exp: payload.iat - 1 },
    ])
      expect(jwtPayloadSchema.safeParse(claims).success).toBe(false);
    // The Program gives the Project; the claim is dropped.
    expect(
      jwtPayloadSchema.parse({ ...payload, projectId: "project" }),
    ).not.toHaveProperty("projectId");
  });

  it("read the scope claim as a list of Widget scopes", () => {
    expect(jwtPayloadSchema.parse(payload).scope).toEqual(["widget:read"]);
    // An unknown scope, an empty item, another separator, a repeated scope,
    // or a list longer than the scopes refuses the token.
    for (const scope of [
      "",
      "binding:write",
      "widget:read widget:read",
      "widget:read binding:write",
      "widget:read ",
      "widget:read,widget:read",
      " widget:read",
      ["widget:read"],
    ])
      expect(jwtPayloadSchema.safeParse({ ...payload, scope }).success).toBe(
        false,
      );
  });

  it("name the participant by its external ID and kind", () => {
    expect(jwtPayloadSchema.parse(payload)).toMatchObject({
      sub: "org_a",
      participantKind: "group",
    });
    const { participantKind: _kind, ...kindless } = payload;
    for (const claims of [
      kindless,
      { ...payload, participantKind: "business" },
      { ...payload, participantKind: "account" },
      { ...payload, sub: "" },
      { ...payload, sub: "   " },
      { ...payload, sub: "a".repeat(513) },
    ])
      expect(jwtPayloadSchema.safeParse(claims).success).toBe(false);
    // The token names no actor; an extra claim is dropped.
    expect(
      jwtPayloadSchema.parse({ ...payload, actorExternalUserId: "user_1" }),
    ).not.toHaveProperty("actorExternalUserId");
  });
});
