import { describe, expect, it } from "vitest";
import { defaultWidgetConfig, widgetConfigSchema } from "./widget-config";

const parse = (patch: Record<string, unknown>) =>
  widgetConfigSchema.safeParse({ ...defaultWidgetConfig, ...patch }).success;

describe("widgetConfigSchema help fields", () => {
  it("reads a config without them", () => {
    expect(parse({})).toBe(true);
  });

  it("takes an https terms link or none", () => {
    expect(parse({ termsUrl: "https://example.com/terms" })).toBe(true);
    expect(parse({ termsUrl: "" })).toBe(true);
    expect(parse({ termsUrl: "http://example.com/terms" })).toBe(false);
    expect(parse({ termsUrl: "javascript:alert(1)" })).toBe(false);
  });

  it("limits the notes to 1000 characters", () => {
    expect(parse({ helpText: "a".repeat(1000) })).toBe(true);
    expect(parse({ helpText: "a".repeat(1001) })).toBe(false);
  });
});
