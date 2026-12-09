import { describe, expect, it } from "vitest";
import { searchSettingsPages } from "./settings-pages";

describe("settings search", () => {
  it("matches settings pages by name or path, not by the IDs, and links them under the Workspace", () => {
    expect(searchSettingsPages("prj_acme", "ws_a", "prj_acme")).toEqual([]);
    expect(searchSettingsPages("secrets", "ws_a", "prj_acme")).toEqual([
      {
        id: "project-secrets-settings",
        name: "Project Secrets",
        href: "/ws_a/prj_acme/settings/secrets",
      },
    ]);
    expect(searchSettingsPages("units", "ws_a", "prj_acme")).toEqual([
      {
        id: "project-custom-units-settings",
        name: "Custom units",
        href: "/ws_a/prj_acme/settings/custom-units",
      },
    ]);
    expect(searchSettingsPages("API", "ws_a", "prj_acme")).toEqual([
      {
        id: "api-settings",
        name: "API",
        href: "/ws_a/settings/api-keys",
      },
    ]);
  });

  it("matches nothing for a blank query", () => {
    expect(searchSettingsPages("  ", "ws_a", "prj_acme")).toEqual([]);
  });
});
