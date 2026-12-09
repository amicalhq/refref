# Attribution landing script

The landing script exchanges a referral handoff for the browser's referral handle and keeps the handle in a first-party cookie. Add it to the pages where a referral link can land. The Project hosts nothing else for capture. The Assets app (`apps/assets`) serves the bundle.

```html
<script
  src="http://localhost:3005/scripts/attribution.js"
  data-api-url="http://localhost:3001"
  defer
></script>
```

- `data-api-url` is the RefRef API. Without it, the script uses the `VITE_REFREF_API_ENDPOINT` of its build.
- `data-cookie-domain` is optional. It sets the `Domain` of the cookie. Without it, the cookie gets the registrable domain of the page (`www.example.co.uk` gives `example.co.uk`), so every subdomain, such as `app.` or `api.`, gets the handle. The script finds that domain with a short-lived test cookie, `refref_probe`. On `localhost`, the cookie is host-only.

## Capture

When the URL has `refref_handoff`, the script posts `{ handoffToken, handle? }` to `POST /v1/capture` of the API, with no credentials. `handle` is the value of the `refref_handle` cookie, if the browser has one. The response `{ handle, app? }` names the handle that now holds the click; `app` is for [mobile apps](#mobile-apps). The script writes the handle to the first-party cookie `refref_handle`: `Path=/`, `Max-Age` 90 days, `SameSite=Lax`, `Secure` on HTTPS, and the `Domain` above. The cookie is not `HttpOnly`, so the script can present it at the next click. Then the script removes only `refref_handoff` from the URL. A URL without `refref_handoff` sends no request and writes no cookie.

- A refused handoff (a 4xx response other than 429), such as an expired or forged one, is removed from the URL. The cookie does not change.
- A server error, a rate limit, or a network failure keeps the handoff in the URL. The next call to `capture()` tries it again.
- A handoff that a single-page app puts in the URL during an exchange is exchanged before the call resolves.

The Project backend reads `refref_handle` when it creates the account, and identifies the handle to the participant: with the signup (`identify: { handle }` on `POST /v1/track/events`) or with `POST /v1/identify`. Facts carry no browser data, and the browser never holds a Project key or client secret.

```js
await window.RefRefAttribution.capture();
```

`capture()` exchanges the handoff of the current URL, if any. Calls in one document share the active exchange. The promise always resolves, also when capture fails: capture never blocks the page. A signup form can wait for it, with a time limit, so the backend sees the cookie; a later fact does not need to wait. The script calls `capture()` once when it loads.

The exchanges of one origin run one at a time under the Web Lock `refref-attribution-capture`, so two tabs that start without a handle do not start two handles. Web Locks exist only on HTTPS or a trustworthy localhost origin; without them, capture runs without the lock.

A Content Security Policy must allow the Assets host in `script-src` and the API host in `connect-src`.

## Mobile apps

A Project can name its app: the Google Play package, the App Store ID, and two switches, the Android redirect and the iOS interstitial, which are off by default. The response of `POST /v1/capture` then has `app`: the identifiers, the switches, the Project's brand, and `showBranding`. The script acts only after it exchanged a handoff on this page load, and only when the response has `app`:

- **Android phone.** The user agent has `Android`, and `navigator.userAgentData.mobile` is true; without client hints, the user agent has `Mobile`. When `androidRedirect` is on and a package exists, the script replaces the page with `https://play.google.com/store/apps/details?id=<package>&referrer=<referrer>`, where `<referrer>` is the URL-encoded `refref_handle=<handle>`. Google Play gives the referrer to the app after the install.
- **iPhone.** The user agent has `iPhone` or `iPod`. When `iosInterstitial` is on and an App Store ID exists, the script shows an interstitial in a shadow root: the brand, "Get {name} on the App Store", the button "Open the App Store", "Continue on the website", and "Powered by RefRef" when `showBranding` is true. The button copies `<page origin>/?refref_handle=<handle>` and then opens the App Store. A failed copy still opens the App Store. "Continue on the website" and Escape close the interstitial.
- **Other devices** get nothing. iPadOS reports a desktop browser, and an Android tablet has no `Mobile` in its user agent, so tablets are out.

The script tag can change this on its page:

- `data-play-package` and `data-app-store-id` replace the identifiers of the Project, for example for a test build. A value without the format of the Project setting is ignored.
- `data-mobile="off"` turns the behavior off, for example on a page with mobile web signup.

The redirect and the interstitial come after the exchange, and a failure leaves the page as it is. The styles of the interstitial are a constructable stylesheet, so `style-src` needs no `'unsafe-inline'`; `img-src` must allow the host of the Project's logo and icon.

The app carries the handle from the store to account creation: it reads `refref_handle` from the Play Install Referrer (Android) or from the copied link (iOS), keeps the newest handle until the account exists, and its backend then identifies the handle as on the web.

## Server-set cookie

Safari limits a cookie that a script writes to 7 days. A backend can keep the handle longer: in its responses, it sets the same cookie again with the value that the request carries, the same attributes, and not `HttpOnly`. The backend does not create or change the value; only RefRef creates handles. The [Better Auth plugin](../refref-better-auth/README.md) has an endpoint that does this.

## Checks

```bash
pnpm -F @refref/attribution-script test:run
pnpm -F @refref/attribution-script type:check
pnpm -F @refref/attribution-script lint
pnpm -F @refref/attribution-script build
```

`pnpm dev` serves a small demo page (`index.html`). Build the Assets app after a change, so that it copies the new bundle.
