import { describe, expect, it } from "vitest";
import {
  isValidWorkspaceSlug,
  readableWorkspaceSlug,
} from "../src/workspace-slug.js";

describe("readableWorkspaceSlug", () => {
  it("reads as the name, with a short suffix", () => {
    expect(readableWorkspaceSlug("Jane Doe", "k3f9")).toBe("jane-doe-k3f9");
  });

  it("keeps only lowercase ASCII letters, digits, and single hyphens", () => {
    expect(readableWorkspaceSlug("  Zoë's  Café & Co!! ", "ab12")).toBe(
      "zoe-s-cafe-co-ab12",
    );
    expect(readableWorkspaceSlug("株式会社", "ab12")).toBe("workspace-ab12");
  });

  it("caps the readable part at 40 characters", () => {
    const slug = readableWorkspaceSlug("a".repeat(60), "ab12");
    expect(slug).toBe(`${"a".repeat(40)}-ab12`);
  });

  it("adds a random suffix of four letters or digits", () => {
    expect(readableWorkspaceSlug("Acme")).toMatch(/^acme-[a-z0-9]{4}$/);
  });
});

describe("isValidWorkspaceSlug", () => {
  it("accepts lowercase letters, digits, and single inner hyphens", () => {
    for (const slug of ["acme", "refref-demo", "jane-doe-k3f9", "a1"])
      expect(isValidWorkspaceSlug(slug)).toBe(true);
  });

  it("refuses other characters, edge hyphens, and double hyphens", () => {
    for (const slug of [
      "Acme",
      "a/b",
      "foo bar",
      "%2F",
      "-a",
      "a-",
      "a--b",
      "",
    ])
      expect(isValidWorkspaceSlug(slug)).toBe(false);
  });

  it("accepts a former page segment, since no URL uses the slug", () => {
    for (const slug of ["settings", "kit", "projects", "w"])
      expect(isValidWorkspaceSlug(slug)).toBe(true);
    expect(isValidWorkspaceSlug("Settings")).toBe(false);
  });

  it("accepts every slug readableWorkspaceSlug makes", () => {
    for (const name of ["Jane Doe", "株式会社", "  --x--  ", "a".repeat(80)])
      expect(isValidWorkspaceSlug(readableWorkspaceSlug(name))).toBe(true);
  });
});
