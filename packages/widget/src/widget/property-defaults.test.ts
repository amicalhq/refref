import { expect, it } from "vitest";
import { withPropertyDefaults } from "./property-defaults";

// The form of Tailwind 4: the defaults behind a test for old browsers.
const tailwind = `@layer properties {
  @supports (((-webkit-hyphens: none)) and (not (margin-trim: inline))) or ((-moz-orient: inline) and (not (color: rgb(from red r g b)))) {
    *, ::before, ::after, ::backdrop {
      --tw-border-style: solid;
      --tw-ring-offset-width: 0px;
    }
  }
}
@property --tw-ring-offset-width {
  syntax: "<length>";
  inherits: false;
  initial-value: 0;
}`;

it("applies Tailwind's defaults in every browser, in their layer", () => {
  expect(withPropertyDefaults(tailwind)).toBe(
    tailwind.replace(/@supports [^{]*\{/, "@supports (display: block) {"),
  );
  expect(withPropertyDefaults(tailwind)).toContain(
    "@layer properties {\n  @supports (display: block) {\n    *, ::before, ::after, ::backdrop {",
  );
});

it("keeps a stylesheet without the defaults rule as it is", () => {
  const css = "@layer utilities { .border { border-width: 1px; } }";
  expect(withPropertyDefaults(css)).toBe(css);
});
