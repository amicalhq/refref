import { describe, expect, it } from "vitest";
import { importThemeCss } from "./widget-theme-import";

describe("importThemeCss", () => {
  it("takes the light and dark tokens of a shadcn globals.css", () => {
    const css = `
      @layer base {
        :root {
          --radius: 0.625rem;
          --background: oklch(1 0 0);
          --primary: oklch(0.205 0 0); /* brand */
          --primary-foreground: #fafafa;
          --chart-1: oklch(0.6 0.2 40);
        }
        .dark {
          --background: oklch(0.145 0 0);
          --primary: 210 40% 98%;
          --sidebar: #111;
        }
      }`;
    expect(importThemeCss(css)).toEqual({
      overrides: {
        light: {
          background: "oklch(1 0 0)",
          primary: "oklch(0.205 0 0)",
          "primary-foreground": "#fafafa",
        },
        dark: {
          background: "oklch(0.145 0 0)",
          primary: "hsl(210 40% 98%)",
        },
      },
      radius: 10,
      invalid: [],
      ignored: ["--chart-1", "--sidebar"],
    });
  });

  it("refuses a value that is not a color and clamps the radius", () => {
    expect(
      importThemeCss(
        ":root { --radius: 2rem; --primary: url(https://x.test); --ring: var(--primary); }",
      ),
    ).toEqual({
      overrides: { light: {}, dark: {} },
      radius: 28,
      invalid: ["--primary", "--ring"],
      ignored: [],
    });
  });

  it("finds nothing in CSS without a theme block", () => {
    expect(importThemeCss("body { color: red; }")).toEqual({
      overrides: { light: {}, dark: {} },
      invalid: [],
      ignored: [],
    });
  });
});
