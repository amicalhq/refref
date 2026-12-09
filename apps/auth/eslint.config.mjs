import { config } from "@refref/eslint-config/react-internal";

/** @type {import("eslint").Linter.Config} */
export default [
  ...config,
  // The TanStack Router plugin generates the route tree.
  { ignores: ["src/routeTree.gen.ts"] },
];
