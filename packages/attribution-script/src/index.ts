/**
 * The landing script: it exchanges the handoff of a referral click with
 * RefRef for the browser's handle, and keeps the handle ID in a first-party
 * cookie. The Project hosts no capture endpoint. On a phone, it then sends
 * the arrival to the store of the Project's app with the handle.
 */
const cookieName = "refref_handle";
const probeName = "refref_probe";
const cookieMaxAge = 90 * 24 * 60 * 60;
// `document.currentScript` names the loading script only while it runs.
const script = typeof document === "undefined" ? null : document.currentScript;
const apiUrl = (
  script?.dataset.apiUrl ??
  import.meta.env.VITE_REFREF_API_ENDPOINT ??
  ""
).replace(/\/$/, "");
const cookieDomain = script?.dataset.cookieDomain;
// The patterns and the package length limit of
// `packages/types/src/mobile-app.ts`. The script has no runtime dependencies,
// so it keeps a copy.
const androidPackageNamePattern =
  /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const appStoreIdPattern = /^[0-9]{1,20}$/;
// The mobile overrides of the script tag, when they are valid.
const playPackageOverride = override(
  script?.dataset.playPackage,
  androidPackageNamePattern,
);
const appStoreIdOverride = override(
  script?.dataset.appStoreId,
  appStoreIdPattern,
);
const mobileOff = script?.dataset.mobile === "off";

/** The Project's app in the capture response. */
interface App {
  playPackageName: string | null;
  appStoreId: string | null;
  androidRedirect: boolean;
  iosInterstitial: boolean;
  brand: {
    name: string;
    logoUrl: string | null;
    logoDarkUrl: string | null;
    iconUrl: string | null;
    color: string | null;
  };
  showBranding: boolean;
}
/** The newest exchange of this page load that returned the Project's app. */
let arrival: { handle: string; app: App } | undefined;
/** Closes the open iOS interstitial, if one is open. */
let closeInterstitial: (() => void) | undefined;

const handoff = () =>
  new URL(window.location.href).searchParams.get("refref_handoff");

function readCookie(name: string): string | undefined {
  for (const pair of document.cookie.split(";")) {
    const [key, value] = pair.trim().split("=");
    if (key === name && value) return value;
  }
  return undefined;
}

/**
 * The registrable domain of the page, so that every subdomain (`app.`,
 * `api.`) gets the handle. The browser refuses a cookie on a public suffix
 * such as `co.uk`, so the shortest parent domain that keeps a test cookie is
 * the registrable domain. `localhost` stays host-only.
 */
function registrableDomain(): string | undefined {
  const labels = window.location.hostname.split(".");
  for (let start = labels.length - 2; start >= 0; start--) {
    const domain = labels.slice(start).join(".");
    document.cookie = `${probeName}=1; Path=/; Domain=${domain}`;
    if (readCookie(probeName)) {
      document.cookie = `${probeName}=; Path=/; Domain=${domain}; Max-Age=0`;
      return domain;
    }
  }
  return undefined;
}

function writeHandle(handle: string) {
  const domain = cookieDomain ?? registrableDomain();
  // A handle ID has only URL-safe characters, so the cookie value is the ID.
  document.cookie = [
    `${cookieName}=${handle}`,
    "Path=/",
    `Max-Age=${cookieMaxAge}`,
    "SameSite=Lax",
    ...(window.location.protocol === "https:" ? ["Secure"] : []),
    ...(domain ? [`Domain=${domain}`] : []),
  ].join("; ");
}

function removeHandoff(handoffToken: string) {
  // SPA navigation can replace the arrival while a request is in flight.
  if (handoff() !== handoffToken) return;
  const clean = new URL(window.location.href);
  clean.searchParams.delete("refref_handoff");
  window.history.replaceState(window.history.state, "", clean);
}

/** Exchanges one handoff. A failure that a retry can fix keeps the handoff in the URL. */
async function exchange(handoffToken: string) {
  const handle = readCookie(cookieName);
  const response = await fetch(`${apiUrl}/v1/capture`, {
    method: "POST",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(handle ? { handoffToken, handle } : { handoffToken }),
  });
  if (response.ok) {
    const { handle, app } = (await response.json()) as {
      handle?: unknown;
      app?: App;
    };
    if (typeof handle !== "string")
      throw new Error("Referral capture returned no handle.");
    writeHandle(handle);
    arrival = app && { handle, app };
  } else if (response.status >= 500 || response.status === 429) {
    throw new Error("Referral capture failed. A later capture retries it.");
  }
  // A refused handoff (forged, expired, or of an ended Program) stays refused.
  removeHandoff(handoffToken);
}

async function drain() {
  for (let token = handoff(); token; token = handoff()) await exchange(token);
}

/**
 * Two tabs that start without a handle must not start two handles, so the
 * exchanges of one origin run one after the other. Web Locks exist only in
 * secure contexts; without them, capture runs unlocked.
 */
function underLock(work: () => Promise<void>) {
  if (!("locks" in navigator)) return work();
  return navigator.locks.request("refref-attribution-capture", work);
}

/** A script tag value that matches the pattern, else undefined. */
function override(value: string | undefined, pattern: RegExp) {
  const trimmed = value?.trim();
  return trimmed && trimmed.length <= 255 && pattern.test(trimmed)
    ? trimmed
    : undefined;
}

/**
 * The phone platform of the browser. An Android tablet has no "Mobile" in
 * its user agent, and iPadOS reports a desktop browser, so tablets get none.
 */
function phone(): "android" | "ios" | undefined {
  const agent = navigator.userAgent;
  if (/iPhone|iPod/.test(agent)) return "ios";
  if (!agent.includes("Android")) return undefined;
  return (navigator.userAgentData?.mobile ?? /Mobile/.test(agent))
    ? "android"
    : undefined;
}

// The brand color can match the dialog (no brand color in dark mode, or a
// very light or dark brand), so the primary button keeps a ring of the
// scheme, and focus outlines use the text color.
const interstitialStyles = `
:host { all: initial; position: fixed; inset: 0; z-index: 2147483647; font-family: system-ui, -apple-system, sans-serif; }
.backdrop { position: absolute; inset: 0; display: flex; align-items: flex-end; justify-content: center; background: rgb(0 0 0 / 0.45); }
.dialog { box-sizing: border-box; width: calc(100% - 32px); max-width: 420px; margin: 16px; padding: 24px; border-radius: 16px; background: #ffffff; color: #18181b; text-align: center; box-shadow: 0 10px 40px rgb(0 0 0 / 0.25); }
.brand { display: flex; flex-direction: column; align-items: center; gap: 8px; }
.brand img { display: block; max-width: 160px; max-height: 48px; }
.name { font-size: 15px; font-weight: 600; }
h2 { margin: 16px 0 8px; font-size: 20px; line-height: 1.3; }
p { margin: 0 0 20px; font-size: 14px; line-height: 1.45; color: #52525b; }
button { display: block; box-sizing: border-box; width: 100%; min-height: 44px; border: 0; border-radius: 10px; font: inherit; font-size: 16px; font-weight: 600; cursor: pointer; }
.primary { background: var(--refref-brand); color: var(--refref-brand-text); box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.15); }
.secondary { margin-top: 8px; background: transparent; color: inherit; }
.badge { display: inline-block; margin-top: 12px; font-size: 12px; color: #71717a; text-decoration: none; }
button:focus-visible, a:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
@media (prefers-color-scheme: dark) {
  .dialog { background: #18181b; color: #fafafa; }
  p, .badge { color: #a1a1aa; }
  .primary { box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.35); }
}`;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  properties: Partial<HTMLElementTagNameMap[K]>,
  ...children: (Node | string)[]
) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

/** The logo, with the dark logo under a dark color scheme, else the icon. */
function brandImage({ logoUrl, logoDarkUrl, iconUrl }: App["brand"]) {
  if (!logoUrl)
    return iconUrl ? [element("img", { src: iconUrl, alt: "" })] : [];
  const dark = logoDarkUrl
    ? [
        element("source", {
          media: "(prefers-color-scheme: dark)",
          srcset: logoDarkUrl,
        }),
      ]
    : [];
  return [
    element("picture", {}, ...dark, element("img", { src: logoUrl, alt: "" })),
  ];
}

// The WCAG text rule of `readableOn` in `packages/types/src/color-contrast.ts`,
// which the Widget uses; the script keeps a copy.
/** The relative luminance of a `#rrggbb` color. */
function luminance(color: string) {
  return [0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => {
    const value = parseInt(color.slice(1 + 2 * index, 3 + 2 * index), 16) / 255;
    return (
      sum +
      weight *
        (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    );
  }, 0);
}
const contrast = (a: number, b: number) =>
  (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
/** White or near-black, whichever reads better on the `#rrggbb` color. */
function readableOn(color: string) {
  const value = luminance(color);
  return contrast(1, value) >= contrast(luminance("#111111"), value)
    ? "#ffffff"
    : "#111111";
}

/**
 * The iOS interstitial in a shadow root. Its styles are a constructable
 * stylesheet, so a Content Security Policy needs no `'unsafe-inline'` in
 * `style-src`; a browser without one gets no interstitial. A browser lets a
 * page write to the clipboard only during a tap, so the primary button copies
 * a web URL with the handle, which the app can detect, and then opens the App
 * Store. A failed copy still opens the App Store.
 */
function showInterstitial(handle: string, appStoreId: string, app: App) {
  if (!("adoptedStyleSheets" in ShadowRoot.prototype)) return;
  // A later arrival on the same page replaces an open interstitial.
  closeInterstitial?.();
  const { brand } = app;
  // The default brand color of `packages/types`.
  const color =
    brand.color && /^#[0-9a-f]{6}$/i.test(brand.color)
      ? brand.color
      : "#18181b";
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(
    `:host { --refref-brand: ${color}; --refref-brand-text: ${readableOn(color)}; }${interstitialStyles}`,
  );
  const host = document.createElement("refref-app-interstitial");
  const shadow = host.attachShadow({ mode: "open" });
  shadow.adoptedStyleSheets = [sheet];
  const primary = element(
    "button",
    { type: "button", className: "primary" },
    "Open the App Store",
  );
  const secondary = element(
    "button",
    { type: "button", className: "secondary" },
    "Continue on the website",
  );
  const badge = app.showBranding
    ? [
        element(
          "a",
          {
            className: "badge",
            href: "https://refref.ai",
            target: "_blank",
            rel: "noopener noreferrer",
          },
          "Powered by RefRef",
        ),
      ]
    : [];
  const dialog = element(
    "div",
    { className: "dialog" },
    element(
      "div",
      { className: "brand" },
      ...brandImage(brand),
      element("span", { className: "name" }, brand.name),
    ),
    element("h2", { id: "title" }, `Get ${brand.name} on the App Store`),
    element(
      "p",
      { id: "note" },
      "The button copies a link, so the app can find your invitation after you install it.",
    ),
    primary,
    secondary,
    ...badge,
  );
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-labelledby", "title");
  dialog.setAttribute("aria-describedby", "note");
  shadow.append(element("div", { className: "backdrop" }, dialog));

  const previous = document.activeElement;
  const dismiss = () => {
    host.remove();
    document.removeEventListener("keydown", keydown);
    closeInterstitial = undefined;
    if (previous instanceof HTMLElement) previous.focus();
  };
  // The dialog is modal: Escape closes it, and Tab keeps the focus in it.
  const focusable: HTMLElement[] = [primary, secondary, ...badge];
  const keydown = (event: KeyboardEvent) => {
    if (event.key === "Escape") dismiss();
    if (event.key !== "Tab") return;
    event.preventDefault();
    const at = focusable.indexOf(shadow.activeElement as HTMLElement);
    const next =
      at === -1
        ? event.shiftKey
          ? focusable.length - 1
          : 0
        : (at + (event.shiftKey ? -1 : 1) + focusable.length) %
          focusable.length;
    focusable[next]?.focus();
  };
  primary.addEventListener("click", () => {
    const store = () => {
      window.location.assign(`https://apps.apple.com/app/id${appStoreId}`);
    };
    const link = `${window.location.origin}/?refref_handle=${encodeURIComponent(handle)}`;
    try {
      navigator.clipboard.writeText(link).then(store, store);
    } catch {
      store();
    }
  });
  secondary.addEventListener("click", dismiss);
  document.addEventListener("keydown", keydown);
  document.body.append(host);
  closeInterstitial = dismiss;
  primary.focus();
}

/**
 * After a referral arrival on a phone: Android goes to
 * Google Play with `refref_handle=<handle>` in the install referrer, and an
 * iPhone gets the interstitial, each when its switch is on and its store
 * identifier exists. `data-mobile="off"` turns it off on the page. A failure
 * leaves the page as it is.
 */
function openApp() {
  const found = arrival;
  arrival = undefined;
  if (!found || mobileOff) return;
  const { handle, app } = found;
  try {
    const platform = phone();
    if (platform === "android" && app.androidRedirect) {
      const pkg = playPackageOverride ?? app.playPackageName;
      if (pkg)
        window.location.replace(
          `https://play.google.com/store/apps/details?id=${encodeURIComponent(pkg)}&referrer=${encodeURIComponent(`refref_handle=${handle}`)}`,
        );
    } else if (platform === "ios" && app.iosInterstitial) {
      const id = appStoreIdOverride ?? app.appStoreId;
      if (id) showInterstitial(handle, id, app);
    }
  } catch {
    // The page stays as it is.
  }
}

let pending: Promise<void> | undefined;
/**
 * Exchanges the handoff of the current URL, if any, and then acts on a
 * phone. Calls share the active exchange. The promise always resolves:
 * capture never blocks the page.
 */
export function capture(): Promise<void> {
  if (!pending && !handoff()) return Promise.resolve();
  pending ??= underLock(drain)
    .catch(() => {
      // The handoff stays in the URL; the next capture retries it.
    })
    .then(openApp)
    .finally(() => {
      pending = undefined;
    });
  return pending;
}
const RefRefAttribution = { capture };

declare global {
  interface Window {
    RefRefAttribution: typeof RefRefAttribution;
  }
  // User-Agent Client Hints, which only some browsers have.
  interface Navigator {
    userAgentData?: { mobile: boolean };
  }
}
if (typeof window !== "undefined") {
  window.RefRefAttribution = RefRefAttribution;
  void RefRefAttribution.capture();
}
export default RefRefAttribution;
