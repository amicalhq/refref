import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import turboPlugin from "eslint-plugin-turbo";
import globals from "globals";
import tseslint from "typescript-eslint";

/**
 * A shared ESLint configuration for the repository.
 *
 * @type {import("eslint").Linter.Config[]}
 * */
export const config = [
  {
    ignores: [
      "**/dist/**",
      "**/.next/**",
      "**/coverage/**",
      "**/next-env.d.ts",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    // Type-aware rules. Each TypeScript file must belong to a tsconfig.json project.
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: process.cwd(),
      },
    },
    rules: {
      // Omitting a property from a rest spread is intentional use.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { ignoreRestSiblings: true },
      ],
      // `a?.b` or `a ?? b` when a is not nullable, and constant conditions.
      "@typescript-eslint/no-unnecessary-condition": "error",
      // `String(s)`, `!!b`, or `+n` when the value already has that type.
      "@typescript-eslint/no-unnecessary-type-conversion": "error",
      // Fastify plugins, React `act` callbacks, and Better Auth middleware are
      // async by contract, and an async function without `await` is a valid
      // way to return a promise. `no-floating-promises` and
      // `no-misused-promises` still report promise misuse.
      "@typescript-eslint/require-await": "off",
    },
  },
  {
    // Plain JavaScript files in this repository are Node config and build scripts.
    // They are not in a tsconfig.json project, so type-aware rules do not apply.
    ...tseslint.configs.disableTypeChecked,
    files: ["**/*.{js,cjs,mjs}"],
  },
  {
    files: ["**/*.{js,cjs,mjs}"],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    // An untargeted `onConflictDoNothing()` also ignores a primary-key
    // collision of a random ID, and the read after it then sees the wrong
    // row. Name the unique key that the insert may repeat.
    files: ["**/src/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name='onConflictDoNothing'][arguments.length=0]",
          message:
            "Give onConflictDoNothing a target, so a primary-key collision fails the insert.",
        },
      ],
    },
  },
  {
    plugins: {
      turbo: turboPlugin,
    },
    rules: {
      "turbo/no-undeclared-env-vars": "error",
    },
  },
  eslintConfigPrettier,
];
