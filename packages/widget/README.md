# Referral Widget

`@refref/widget` is the embeddable Referral Widget. It shows one participant its referral link or code, the share buttons, and its referrals and Rewards. The participant is the one that the Widget JWT names, in its open enrollment in the referral Program that the JWT names. Widget init enrolls a participant that was never enrolled in the Program, with its code; it creates no referrals and emits no Events.

```html
<script>
  window.RefRef = window.RefRef || [];
  window.RefRef.push([
    "init",
    {
      // Names the Program and the participant; the page names neither.
      token: "backend-issued-widget-jwt",
      // Optional: gets a new token from your backend when one expires.
      getToken: () =>
        fetch("/refref/widget-token")
          .then((response) => response.json())
          .then((body) => body.token),
      apiUrl: "http://localhost:3001",
    },
  ]);
</script>
<script src="http://localhost:3005/widget.js" defer></script>
```

`window.RefRef` accepts each command (`init`, `open`, `close`, `toggle`, `setConfig`, `getConfig`) as a `push` array or as a direct call. The script queues commands until it is ready. `window.RefRef.isOpen` gives the open state. A failed `init` is logged to the console; a direct `init` call on the ready script also returns the rejected promise.

## The Widget JWT

The trusted Project backend signs the JWT with the Project client secret and decides who may see the code of a participant. Never expose the secret in browser code. The JWT is HS256 with:

| Claim             | Value                                                    |
| ----------------- | -------------------------------------------------------- |
| `typ` (header)    | `refref-widget+jwt`                                      |
| `aud`             | `refref-widget`                                          |
| `programId`       | The referral Program of the Widget                       |
| `sub`             | The external ID of the participant                       |
| `participantKind` | `individual` or `group`                                  |
| `scope`           | `widget:read`                                            |
| `email`           | Optional: the contact email of the participant           |
| `iat`, `exp`      | The issue time, and an expiry no more than 3 hours later |

The JWT names no Project: the Program gives the Project and its signing secret. When the API refuses an expired token (401), the Widget calls `getToken`, keeps the new token, and sends the request once more.

`POST /v1/widget/init` has no body. It resolves the participant `(participantKind, sub)` in the Project of the Program, or creates it, and enrolls it when it was never enrolled and the Program is active. For an enrolled participant it returns the Program's `widgetConfig` with the participant's link, the Project's `brand`, the Program's `offer`, and `showBranding`. For a Program without a landing page, the link is null and the Widget shows the code, with "Copy code" and the share targets that can carry text. A participant whose enrollment ended gets `status=not_enrolled`; when it was enrolled in the Program before, init gives its `history`, and the Widget shows only its Rewards tab.

## Embed modes

| Mode           | How the page uses it                                                                         | Container                                                                               |
| -------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Floating       | The script only; `widgetConfig.launcher.style` is `pill`, `icon`, or `tab`                   | A popover at the launcher                                                               |
| Custom trigger | Any element with a `data-refref-open` attribute, or `RefRef.open()`; `launcher.style` `none` | A popover at that element; `RefRef.open()` without a launcher opens a centered dialog   |
| Inline         | `init({ mount: "#refer" })`, with a selector or an element                                   | A card in the page flow, without a launcher; `data-refref-open` and `open()` do nothing |

Below 640px the popover and the dialog are a bottom sheet. Focus moves into the panel when it opens; Escape and the close button return it to the element that opened it.

## Configuration

`widgetConfig` (`widgetConfigSchema` of `@refref/types`) has the `theme` (preset, brand color, light or dark mode, radius, font, density, and color overrides), the `launcher` (style, position, offsets, size, phone behavior, icon, text), the `share` platforms and icon style, the texts (`title`, `subtitle`, `shareMessage`), `showBadge`, and the "How it works" notes (`helpText`, `termsUrl`). `resolveWidgetTheme` of `@refref/ui/lib/widget-theme` turns the theme into the CSS tokens.

`setConfig` merges a patch one level deep, for example `setConfig({ launcher: { text: "Give $20" } })`, and the Widget shows it at once. "Powered by RefRef" shows unless `showBranding` of init is false; a host page cannot hide it.

Referral capture belongs to the [landing script](../attribution-script/README.md). Widget init never reads referral cookies or URL attribution data.

## Rewards tab

The panel has a Share tab and a Rewards tab. The Program's `offer` gives the default headline, the launcher text, and the steps of "How it works" (`offerHeadline`, `offerTriggerText`, and `offerSteps` of `@refref/ui/lib/offer`); the operator's texts win.

- Init loads the first page of `GET /v1/widget/referrals` and `GET /v1/widget/rewards` with the same fresh token. The tab shows an earnings card (the total earned and the friends who joined), then one list: a row for each friend and its Reward, the participant's own welcome Rewards, and "Show more". It reloads the first pages when it opens and they are older than 60 seconds. No Reward data goes to `localStorage`.
- A read that the API refuses with 401 after `getToken` shows "Your session ended", and the lists that loaded stay. Another failure offers a retry.
- The new-Reward dot: init sends `latestRewardAt`, and the Widget keeps the newest Reward that the participant saw in `localStorage` (`refref:rewards-seen:<projectId>:<participantId>`). The dot shows on the launcher and on the Rewards tab until the participant opens the tab.

The presentation is `ReferralWidgetRewards` of `@refref/ui`; [`src/lib/rewards.ts`](src/lib/rewards.ts) has the API calls and the dot.

## In a mobile app

The Assets server hosts one Widget page for app WebViews at `/app/widget`, for example `http://localhost:3005/app/widget`. It shows the Widget inline at full height, with no launcher. The page source is `src/app/`, and `vite.app.config.ts` builds it into `dist/page`.

1. **The token.** The app gets a Widget JWT from its backend and opens `/app/widget#token=<jwt>`. The page reads the token from the fragment and removes the fragment from the address. When the URL has no token, and after a 401, the page asks the app for a token through the bridge.
2. **The navigation rule.** Every link that leaves the Widget navigates the page itself. The app opens every URL outside the page's origin outside the WebView, in the system browser or the target app.
3. **The bridge** (optional) gives the Android share sheet and new tokens. The page sends each message as a JSON string through the first channel that exists: `window.ReactNativeWebView.postMessage`, `window.webkit.messageHandlers.refref.postMessage`, or `window.RefRefNative.postMessage`.

| Message                                        | When                                                                     | What the app does                                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `{"type":"refref:share","text":"…","url":"…"}` | A press on the share-sheet button in a WebView without `navigator.share` | Opens its share sheet. `url` is absent when the Program shares a code.               |
| `{"type":"refref:token"}`                      | The URL has no token, or the API refused the token (401)                 | Gets a new Widget JWT from its backend and calls `window.RefRefApp.setToken(token)`. |

The page waits 10 seconds for a token. The app must answer only messages of the Widget page in the main frame, and must not log WebView URLs, because the fragment holds the token until the page removes it.

## Styles in the shadow root

The Widget renders in a shadow root. Its host resets the inherited properties (`all: initial`) except the font. A browser does not register the `@property` rules of Tailwind 4 in a shadow root, so [`withPropertyDefaults`](src/widget/property-defaults.ts) gives each element their defaults when the Widget mounts.

## Demo mode

`init({ token, demo: true })` makes no network call. The Widget shows a demo sharing link, an example offer, and example referrals and Rewards. The playground (`pnpm -F @refref/widget dev`) has a picker for each state of the Rewards tab.

## Checks

```bash
pnpm -F @refref/widget type:check
pnpm -F @refref/widget lint
pnpm -F @refref/widget test:run
pnpm -F @refref/widget build          # development build
pnpm -F @refref/widget build:release  # production build
```

`build` runs the library build (`vite.config.ts`) and then the app page build (`vite.app.config.ts`). The production build fails when the UMD bundle is larger than its gzip budget in `vite.config.ts`. Build `@refref/assets` to copy the bundles and the app page to the Assets server.
