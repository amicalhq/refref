import pluginNext from "@next/eslint-plugin-next";
import { config as reactConfig } from "./react-internal.js";

/**
 * A custom ESLint configuration for libraries that use Next.js.
 *
 * @type {import("eslint").Linter.Config[]}
 * */
export const nextJsConfig = [
  ...reactConfig,
  pluginNext.configs["core-web-vitals"],
];
