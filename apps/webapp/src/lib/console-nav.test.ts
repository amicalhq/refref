import { describe, expect, it } from "vitest";
import { consoleNav, navItemOf } from "./console-nav";

describe("consoleNav", () => {
  it("groups the people, then the referral activity", () => {
    const titles = (label: string) =>
      consoleNav.groups
        .find((group) => group.label === label)
        ?.items.map((item) => item.title);
    expect(consoleNav.groups.map((group) => group.label)).toEqual([
      undefined,
      "People",
      "Activity",
      "Setup",
    ]);
    expect(titles("People")).toEqual(["Customers"]);
    expect(titles("Activity")).toEqual(["Referrals", "Rewards"]);
  });

  it("puts Settings in Setup, after Developers", () => {
    const setup = consoleNav.groups.find((group) => group.label === "Setup");
    expect(setup?.items.map((item) => item.title)).toEqual([
      "Programs",
      "Developers",
      "Settings",
    ]);
  });
});

describe("navItemOf", () => {
  it("picks the longest matching section", () => {
    expect(
      navItemOf("/ws_a/prj_acme/settings/secrets", "prj_acme").item?.title,
    ).toBe("Settings");
    expect(navItemOf("/ws_a/prj_acme/programs", "prj_acme").item?.title).toBe(
      "Programs",
    );
  });

  it("treats a Settings sub-page as the Settings page, not a record", () => {
    expect(
      navItemOf("/ws_a/prj_acme/settings/general", "prj_acme"),
    ).toMatchObject({
      item: { title: "Settings" },
      rest: false,
    });
    expect(navItemOf("/ws_a/prj_acme/settings/secrets", "prj_acme").rest).toBe(
      true,
    );
  });

  it("marks a record page below its item", () => {
    expect(
      navItemOf("/ws_a/prj_acme/participants/ptc_1", "prj_acme"),
    ).toMatchObject({
      item: { title: "Customers" },
      rest: true,
    });
  });

  it("maps record pages of other sections through aliases", () => {
    expect(navItemOf("/ws_a/prj_acme/activity", "prj_acme").item?.title).toBe(
      "Developers",
    );
    expect(
      navItemOf("/ws_a/prj_acme/referrers/ptc_1", "prj_acme").item?.title,
    ).toBe("Customers");
  });

  it("ignores a trailing slash and works on a Sandbox Project", () => {
    expect(
      navItemOf("/ws_a/prj_acme_sandbox/referrals/", "prj_acme_sandbox"),
    ).toMatchObject({ item: { title: "Referrals" }, rest: false });
  });

  it("reads the page after the Workspace and the Project", () => {
    expect(navItemOf("/ws_b/prj_beta/referrals", "prj_beta").item?.title).toBe(
      "Referrals",
    );
    expect(navItemOf("/ws_b/prj_beta", "prj_beta").item).toBeUndefined();
    // A Project ID in the first segment is not the Project of the page.
    expect(navItemOf("/prj_beta/referrals", "prj_beta").item).toBeUndefined();
  });
});
