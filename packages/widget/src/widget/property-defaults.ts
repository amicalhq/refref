/**
 * The stylesheet with the defaults of Tailwind's variables for each element
 * of a shadow root.
 *
 * Tailwind 4 gives the variables of its utilities their defaults with
 * `@property` rules, for example `--tw-border-style: solid` for `border`. A
 * browser does not register `@property` rules in a shadow root, so in the
 * Widget the border, ring, and shadow utilities would draw nothing. Tailwind
 * also writes the defaults as a rule in its lowest layer, `properties`,
 * behind an `@supports` test that only browsers without `@property` pass.
 * This function makes that test pass in every browser. A stylesheet without
 * the rule stays as it is.
 */
export const withPropertyDefaults = (css: string) =>
  css.replace(
    /(@layer\s+properties\s*\{\s*)@supports\s[^{]*\{/,
    "$1@supports (display: block) {",
  );
