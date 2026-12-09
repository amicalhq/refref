import { config } from "@refref/eslint-config/react-internal";

/** @type {import("eslint").Linter.Config} */
export default [
  ...config,
  {
    ignores: [
      // Components pulled from the shadcn and ReUI registries; regenerated, not edited.
      "src/components/ui/**",
      "src/components/reui/**",
      // Better Auth UI registry components. RefRef edits in them have a
      // `Local change:` comment; keep them after a registry update.
      "src/components/auth/**",
      "src/lib/auth/**",
    ],
  },
];
