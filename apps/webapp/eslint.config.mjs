import { config } from "@refref/eslint-config/react-internal";

/** @type {import("eslint").Linter.Config} */
export default [
  ...config,
  // The TanStack Router plugin generates the route tree.
  { ignores: ["src/routeTree.gen.ts"] },
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      // A route stops its load with a redirect or a not-found result, as
      // TanStack Router documents: `throw redirect(...)`, `throw notFound()`.
      "@typescript-eslint/only-throw-error": [
        "error",
        {
          allow: [
            {
              from: "package",
              package: "@tanstack/router-core",
              name: ["Redirect", "NotFoundError"],
            },
          ],
        },
      ],
    },
  },
];
