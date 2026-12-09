# @refref/ui

Shared React UI of RefRef: the components of the Referral Widget, and the general components, hooks, and theme of a Console.

## Layout

| Path                                    | Import                                                            | Owner                                                       | Rule                                                                                                                                                                                             |
| --------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/components/ui/`                    | `@refref/ui/components/ui/<name>`                                 | shadcn registry (Base UI, `base-nova` style)                | Pulled with the shadcn CLI. Do not edit by hand. Theme them through the tokens in `src/styles/globals.css`, or wrap them. An unavoidable change gets a `Local change:` comment at the top.       |
| `src/components/reui/`                  | `@refref/ui/components/reui/<name>`                               | ReUI registry (`base-nova` style)                           | Same rule as `ui/`. Each file names its source URL.                                                                                                                                              |
| `src/components/auth/`, `src/lib/auth/` | `@refref/ui/components/auth/<name>`, `@refref/ui/lib/auth/<name>` | Better Auth UI registry (`@better-auth-ui`), version 1.7.32 | The auth views and the account and Workspace cards. Same rule as `ui/`. [`src/lib/auth-ui.ts`](src/lib/auth-ui.ts) holds the shared provider options and texts.                                  |
| `src/components/*` (everything else)    | `@refref/ui/components/<name>`                                    | RefRef                                                      | Status badges and the status vocabulary, table cells and columns, page header, stat card, charts, empty state, the app shell, and the Widget components. They take plain props, not API records. |

The Widget components are in `src/components/referral-widget/`: the panel (Share tab, "How it works"), the launcher, the embed modes (`ReferralWidgetPresentation`), the Rewards tab, and a preview for a settings page. The Widget package (`packages/widget`) renders them in a shadow root. `src/lib/widget-theme.ts` resolves the Widget theme into CSS tokens, `src/lib/offer.ts` writes the offer of a Program in words, and `src/lib/widget-samples.ts` holds the example data of the demo mode and the preview.

`@refref/ui/globals.css` holds the theme tokens. `@refref/ui/fonts.css` loads the fonts from `src/styles/fonts` and sets the font variables that the theme reads; import it after `globals.css`.

## Checks

```bash
pnpm -F @refref/ui type:check
pnpm -F @refref/ui lint
```

The package has no test runner; the Widget tests (`pnpm -F @refref/widget test:run`) cover the Widget components.
