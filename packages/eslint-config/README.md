# `@refref/eslint-config`

Shared ESLint flat configurations.

| Export                                 | Use                                | Adds                                                                                                                                                          |
| -------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@refref/eslint-config/base`           | Node and plain TypeScript packages | ESLint recommended rules, typescript-eslint `recommendedTypeChecked` for TypeScript, Node globals for JavaScript config files, `turbo/no-undeclared-env-vars` |
| `@refref/eslint-config/react-internal` | React libraries                    | `base`, React, React Hooks, browser globals                                                                                                                   |
| `@refref/eslint-config/next-js`        | Next.js apps                       | `react-internal`, Next.js Core Web Vitals                                                                                                                     |

Lint errors fail the `lint` task. TypeScript files get the typescript-eslint `recommendedTypeChecked` rules, plus `no-unnecessary-condition` and `no-unnecessary-type-conversion`. Source files (`src/`, except tests) cannot call `onConflictDoNothing()` without a target: an untargeted call also ignores a primary-key collision of a random ID. The type-aware rules need every linted TypeScript file to be in the package `tsconfig.json`, and workspace dependencies must be built first (`lint` depends on `^build`). Plain JavaScript files are not in a `tsconfig.json`, so they get only the rules that do not need type information.

`@typescript-eslint/require-await` is off: Fastify plugins, React `act` callbacks, and Better Auth middleware are async by contract. `no-floating-promises` and `no-misused-promises` still apply:

- Mark a promise that you do not await with `void`, for example `onClick={() => void save()}`.
- Give a JSON body a type or parse it with a schema. Do not let `any` from `JSON.parse` or `response.json()` flow into typed code.
- Vitest types asymmetric matchers, such as `expect.any(String)`, as `any`. When `no-unsafe-assignment` or `no-unsafe-return` reports one, widen it with `as unknown`.

React Hooks rules use the levels of the plugin `recommended` configuration, so `react-hooks/set-state-in-effect` is an error.
