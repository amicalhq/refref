import { describe, expect, it } from "vitest";
import { Route } from "../routes/_signed-out";
import { prefilledEmail } from "./prefill-email";

describe("email prefill", () => {
  it("fills in a valid email", () => {
    expect(prefilledEmail("ada@example.test")).toBe("ada@example.test");
  });

  const domain = "@example.test";
  it.each([
    undefined,
    "",
    "ada",
    "ada@",
    "ada@example",
    " ada@example.test",
    "ada@example.test\n",
    `${"a".repeat(255 - domain.length)}${domain}`,
  ])("ignores the value %j", (value) => {
    expect(prefilledEmail(value)).toBeUndefined();
  });

  it("accepts an email of 254 characters", () => {
    const email = `${"a".repeat(254 - domain.length)}${domain}`;
    expect(prefilledEmail(email)).toBe(email);
  });
});

describe("search of the sign-in and sign-up pages", () => {
  // The search check of the `_signed-out` layout, which both pages use.
  function validateSearch(search: Record<string, unknown>) {
    const validate = Route.options.validateSearch;
    if (typeof validate !== "function") throw new Error("No search check");
    return validate(search);
  }

  it("reads email next to redirectTo", () => {
    expect(
      validateSearch({
        redirectTo: "https://app.example.test/acme/programs?tab=rules",
        email: "ada@example.test",
        other: "x",
      }),
    ).toEqual({
      redirectTo: "https://app.example.test/acme/programs?tab=rules",
      email: "ada@example.test",
    });
  });

  it("drops an email that is not a string", () => {
    expect(validateSearch({ email: ["ada@example.test"] })).toEqual({
      redirectTo: undefined,
      email: undefined,
    });
  });

  it("keeps email when the sign-up of a build without passwords opens sign-in", async () => {
    const beforeLoad = Route.options.beforeLoad;
    if (typeof beforeLoad !== "function") throw new Error("No beforeLoad");
    const search = {
      redirectTo: "https://app.example.test/acme/programs?tab=rules",
      email: "ada@example.test",
    };
    // The redirect throws before the session read, so no client call runs.
    const thrown: unknown = await Promise.resolve()
      .then(async () => {
        await beforeLoad({
          context: {
            config: { signInMethods: { password: false } },
          },
          location: { pathname: "/sign-up" },
          search,
        } as never);
      })
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    expect(thrown).toBeInstanceOf(Response);
    expect(thrown).toMatchObject({ options: { to: "/sign-in", search } });
  });
});
