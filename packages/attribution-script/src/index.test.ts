import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Fetch = (
  url: string,
  init: { body: string; credentials: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
const answer = (status: number, body: unknown = {}) => ({
  ok: status < 300,
  status,
  json: () => Promise.resolve(body),
});
const handled = (handle: string) => answer(200, { handle });
const sent = (fetcher: { mock: { calls: Parameters<Fetch>[] } }) =>
  fetcher.mock.calls.map((call) => JSON.parse(call[1].body) as unknown);
/** The JSDOM instance of the Vitest environment; its cookie jar refuses a
 * public suffix as a browser does. */
declare const jsdom: {
  reconfigure(options: { url: string }): void;
  cookieJar: { getCookieStringSync(url: string): string };
};

let cookieWrites: string[];
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("navigator", {
    locks: {
      request: (_name: string, callback: () => Promise<void>) => callback(),
    },
  });
  document.cookie = "refref_handle=; Max-Age=0; Path=/";
  cookieWrites = [];
  const cookie = Object.getOwnPropertyDescriptor(Document.prototype, "cookie")!;
  vi.spyOn(document, "cookie", "set").mockImplementation((value: string) => {
    cookieWrites.push(value);
    cookie.set!.call(document, value);
  });
  window.history.replaceState({}, "", "/?refref_handoff=signed-token&keep=1");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  jsdom.reconfigure({ url: "http://localhost:3000/" });
});
/** Loads the script as a script tag with these data attributes would. */
async function load(dataset: Record<string, string> = {}) {
  const script = document.createElement("script");
  Object.assign(script.dataset, dataset);
  vi.spyOn(document, "currentScript", "get").mockReturnValue(script);
  return (await import("./index")).default;
}

describe("handoff exchange with RefRef", () => {
  it("exchanges the handoff, keeps the handle in a first-party cookie, and removes only the handoff", async () => {
    const fetcher = vi.fn<Fetch>().mockResolvedValue(handled("hdl_first"));
    vi.stubGlobal("fetch", fetcher);
    window.history.replaceState({}, "", "/signup?refref_handoff=t&keep=1#f");
    const api = await load({ apiUrl: "https://api.example.test/" });
    await api.capture();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(
      "https://api.example.test/v1/capture",
      expect.objectContaining({ method: "POST", credentials: "omit" }),
    );
    expect(sent(fetcher)).toEqual([{ handoffToken: "t" }]);
    expect(cookieWrites.at(-1)).toBe(
      `refref_handle=hdl_first; Path=/; Max-Age=${90 * 86400}; SameSite=Lax`,
    );
    expect(document.cookie).toContain("refref_handle=hdl_first");
    expect(window.location.href).toMatch(/\/signup\?keep=1#f$/);
  });
  it("presents the handle that the browser holds and writes the cookie domain", async () => {
    document.cookie = "refref_handle=hdl_held; Path=/";
    const fetcher = vi.fn<Fetch>().mockResolvedValue(handled("hdl_held"));
    vi.stubGlobal("fetch", fetcher);
    await (await load({ cookieDomain: "example.test" })).capture();
    expect(sent(fetcher)).toEqual([
      { handoffToken: "signed-token", handle: "hdl_held" },
    ]);
    expect(cookieWrites.at(-1)).toMatch(/; Domain=example\.test$/);
  });
  it("shares the handle with every subdomain of the registrable domain", async () => {
    jsdom.reconfigure({
      url: "https://www.acme.co.uk/?refref_handoff=signed-token",
    });
    vi.stubGlobal("fetch", vi.fn<Fetch>().mockResolvedValue(handled("hdl_1")));
    await (await load()).capture();
    expect(cookieWrites.at(-1)).toMatch(/; Secure; Domain=acme\.co\.uk$/);
    // A subdomain gets the handle, and no test cookie is left.
    expect(jsdom.cookieJar.getCookieStringSync("https://app.acme.co.uk/")).toBe(
      "refref_handle=hdl_1",
    );
  });
  it("sends no request and writes no cookie without a handoff", async () => {
    window.history.replaceState({}, "", "/?refcode=untrusted");
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await (await load()).capture();
    expect(fetcher).not.toHaveBeenCalled();
    expect(cookieWrites).toEqual([]);
  });
  it("shares one exchange and captures a newer same-document arrival before it resolves", async () => {
    let resolveFirst!: (value: ReturnType<typeof answer>) => void;
    const fetcher = vi
      .fn<Fetch>()
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
      )
      .mockResolvedValue(handled("hdl_first"));
    vi.stubGlobal("fetch", fetcher);
    const api = await load();
    const pending = api.capture();
    expect(api.capture()).toBe(pending);
    window.history.replaceState({}, "", "/signup?refref_handoff=newer#form");
    resolveFirst(handled("hdl_first"));
    await pending;
    // The second exchange presents the handle that the first one stored.
    expect(sent(fetcher)).toEqual([
      { handoffToken: "signed-token" },
      { handoffToken: "newer", handle: "hdl_first" },
    ]);
    expect(window.location.href).toMatch(/\/signup#form$/);
  });
  it.each([
    ["a server error", () => Promise.resolve(answer(503))],
    ["a rate limit", () => Promise.resolve(answer(429))],
    ["a network failure", () => Promise.reject(new TypeError("offline"))],
  ])(
    "keeps the handoff after %s, never rejects, and retries on the next capture",
    async (_case, failure) => {
      const fetcher = vi.fn<Fetch>().mockImplementation(failure);
      vi.stubGlobal("fetch", fetcher);
      const api = await load();
      await expect(api.capture()).resolves.toBeUndefined();
      expect(window.location.search).toContain("refref_handoff=signed-token");
      expect(cookieWrites).toEqual([]);
      const failed = fetcher.mock.calls.length;
      fetcher.mockResolvedValue(handled("hdl_retry"));
      await api.capture();
      expect(fetcher).toHaveBeenCalledTimes(failed + 1);
      expect(window.location.search).toBe("?keep=1");
      expect(document.cookie).toContain("refref_handle=hdl_retry");
    },
  );
  it("removes a refused handoff and keeps the cookie", async () => {
    document.cookie = "refref_handle=hdl_held; Path=/";
    cookieWrites = [];
    vi.stubGlobal("fetch", vi.fn<Fetch>().mockResolvedValue(answer(400)));
    await (await load()).capture();
    expect(window.location.search).toBe("?keep=1");
    expect(cookieWrites).toEqual([]);
    expect(document.cookie).toContain("refref_handle=hdl_held");
  });
  it("captures without Web Locks", async () => {
    vi.stubGlobal("navigator", {});
    const fetcher = vi.fn<Fetch>().mockResolvedValue(handled("hdl_unlocked"));
    vi.stubGlobal("fetch", fetcher);
    await (await load()).capture();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(document.cookie).toContain("refref_handle=hdl_unlocked");
  });
});

describe("mobile apps", () => {
  const app = {
    playPackageName: "com.acme.app",
    appStoreId: "1234567890",
    androidRedirect: true,
    iosInterstitial: true,
    brand: {
      name: "Acme",
      logoUrl: "https://cdn.acme.test/logo.png",
      logoDarkUrl: "https://cdn.acme.test/logo-dark.png",
      iconUrl: "https://cdn.acme.test/icon.png",
      color: "#0e7490",
    },
    showBranding: true,
  };
  const agents = {
    android:
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
    androidTablet:
      "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    iPhone:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    // iPadOS reports a desktop browser.
    iPad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
    desktop:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  };
  const playUrl = (pkg: string) =>
    `https://play.google.com/store/apps/details?id=${pkg}&referrer=refref_handle%3Dhdl_phone`;

  beforeEach(() => {
    // JSDOM has no constructable stylesheets in shadow roots.
    Object.defineProperty(ShadowRoot.prototype, "adoptedStyleSheets", {
      configurable: true,
      writable: true,
      value: [],
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(ShadowRoot.prototype, "adoptedStyleSheets");
    document.body.replaceChildren();
  });

  /**
   * Loads the script on a browser with this user agent; the capture answers
   * with the body. JSDOM does not navigate, so the location records the
   * navigations of the script.
   */
  async function arrive(
    userAgent: string,
    body: unknown,
    dataset: Record<string, string> = {},
    browser: Record<string, unknown> = {},
  ) {
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockResolvedValue(undefined);
    vi.stubGlobal("navigator", {
      userAgent,
      clipboard: { writeText },
      ...browser,
    });
    const replace = vi.fn<(url: string) => void>();
    const assign = vi.fn<(url: string) => void>();
    // The other properties read the real location, which has no
    // configurable property to proxy.
    const location = window.location;
    vi.stubGlobal(
      "location",
      new Proxy(
        {},
        {
          get: (_target, key) =>
            key === "replace"
              ? replace
              : key === "assign"
                ? assign
                : (Reflect.get(location, key) as unknown),
        },
      ),
    );
    const fetcher = vi.fn<Fetch>().mockResolvedValue(answer(200, body));
    vi.stubGlobal("fetch", fetcher);
    const api = await load(dataset);
    await api.capture();
    return { replace, assign, writeText, fetcher, api };
  }
  const interstitial = () =>
    document.querySelector("refref-app-interstitial")?.shadowRoot ?? null;
  const button = (name: string) => {
    const found = [...(interstitial()?.querySelectorAll("button") ?? [])].find(
      (node) => node.textContent === name,
    );
    if (!found) throw new Error(`No button ${name}`);
    return found;
  };
  /** A capture response with the app, with these changes. */
  const respond = (changes: Record<string, unknown> = {}) => ({
    handle: "hdl_phone",
    app: { ...app, ...changes },
  });

  it.each([agents.android, agents.iPhone])(
    "does nothing when the capture response has no app (%s)",
    async (agent) => {
      const { replace, assign } = await arrive(agent, { handle: "hdl_phone" });
      expect(document.cookie).toContain("refref_handle=hdl_phone");
      expect(replace).not.toHaveBeenCalled();
      expect(assign).not.toHaveBeenCalled();
      expect(interstitial()).toBeNull();
    },
  );

  it.each([
    ["a desktop browser", agents.desktop],
    ["an iPad", agents.iPad],
    ["an Android tablet", agents.androidTablet],
  ])("does nothing on %s", async (_case, agent) => {
    const { replace } = await arrive(agent, respond());
    expect(replace).not.toHaveBeenCalled();
    expect(interstitial()).toBeNull();
  });

  it("does nothing without a handoff on this page load", async () => {
    window.history.replaceState({}, "", "/?refcode=untrusted");
    document.cookie = "refref_handle=hdl_phone; Path=/";
    const { replace, fetcher } = await arrive(agents.android, respond());
    expect(fetcher).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(interstitial()).toBeNull();
  });

  it("sends an Android phone to Google Play with the handle in the install referrer", async () => {
    const { replace } = await arrive(agents.android, respond());
    expect(replace).toHaveBeenCalledExactlyOnceWith(playUrl("com.acme.app"));
    expect(document.cookie).toContain("refref_handle=hdl_phone");
    expect(window.location.search).toBe("?keep=1");
    expect(interstitial()).toBeNull();
  });

  it.each([
    ["a tablet agent with a mobile hint", agents.androidTablet, true, {}, 1],
    ["a phone agent with a desktop hint", agents.android, false, {}, 0],
    ["the switch off", agents.android, true, { androidRedirect: false }, 0],
  ])(
    "prefers the client hint for an Android phone and needs the switch: %s",
    async (_case, agent, mobile, changes, redirects) => {
      const { replace } = await arrive(
        agent,
        respond(changes),
        {},
        { userAgentData: { mobile } },
      );
      expect(replace).toHaveBeenCalledTimes(redirects);
    },
  );

  it("shows the iOS interstitial, copies a link with the handle, and then opens the App Store", async () => {
    const { assign, writeText, replace } = await arrive(
      agents.iPhone,
      respond(),
    );
    expect(replace).not.toHaveBeenCalled();
    const root = interstitial();
    const dialog = root?.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    expect(root?.getElementById("title")?.textContent).toBe(
      "Get Acme on the App Store",
    );
    expect(root?.querySelector(".name")?.textContent).toBe("Acme");
    expect(root?.getElementById("note")?.textContent).toMatch(/copies a link/);
    expect(root?.querySelector("img")?.getAttribute("src")).toBe(
      app.brand.logoUrl,
    );
    expect(
      root
        ?.querySelector('source[media="(prefers-color-scheme: dark)"]')
        ?.getAttribute("srcset"),
    ).toBe(app.brand.logoDarkUrl);
    expect(
      root?.querySelector<HTMLAnchorElement>("a.badge")?.getAttribute("href"),
    ).toBe("https://refref.ai");
    expect(root?.adoptedStyleSheets).toHaveLength(1);
    // Focus moves into the dialog.
    expect(root?.activeElement).toBe(button("Open the App Store"));
    button("Open the App Store").click();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      "http://localhost:3000/?refref_handle=hdl_phone",
    );
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledExactlyOnceWith(
        "https://apps.apple.com/app/id1234567890",
      ),
    );
  });

  it("keeps the focus in the dialog: Tab and Shift+Tab cycle its controls", async () => {
    await arrive(agents.iPhone, respond());
    const root = interstitial();
    const tab = (shiftKey = false) =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true }),
      );
    const badge = root?.querySelector("a.badge");
    tab();
    expect(root?.activeElement).toBe(button("Continue on the website"));
    tab();
    expect(root?.activeElement).toBe(badge);
    tab();
    expect(root?.activeElement).toBe(button("Open the App Store"));
    tab(true);
    expect(root?.activeElement).toBe(badge);
  });

  it("replaces an open interstitial when a later arrival on the page shows one", async () => {
    for (const old of document.querySelectorAll("refref-app-interstitial"))
      old.remove();
    const { api } = await arrive(agents.iPhone, respond());
    window.history.replaceState({}, "", "/?refref_handoff=second-token");
    await api.capture();
    expect(document.querySelectorAll("refref-app-interstitial")).toHaveLength(
      1,
    );
  });

  it.each([
    [
      "the copy is refused",
      { writeText: () => Promise.reject(new Error("NotAllowedError")) },
    ],
    // An insecure page has no Clipboard API.
    ["the page has no Clipboard API", null],
  ])("opens the App Store when %s", async (_case, clipboard) => {
    const { assign } = await arrive(
      agents.iPhone,
      respond(),
      {},
      { clipboard },
    );
    button("Open the App Store").click();
    await vi.waitFor(() => expect(assign).toHaveBeenCalledOnce());
  });

  it.each([
    ["its secondary button", () => button("Continue on the website").click()],
    [
      "Escape",
      () =>
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })),
    ],
  ])("dismisses the interstitial with %s", async (_case, dismiss) => {
    const { assign } = await arrive(agents.iPhone, respond());
    dismiss();
    expect(interstitial()).toBeNull();
    expect(assign).not.toHaveBeenCalled();
  });

  it("shows the icon without a logo and no badge when the Program hides it", async () => {
    await arrive(
      agents.iPhone,
      respond({
        brand: { ...app.brand, logoUrl: null },
        showBranding: false,
      }),
    );
    const root = interstitial();
    expect(root?.querySelector("img")?.getAttribute("src")).toBe(
      app.brand.iconUrl,
    );
    expect(root?.querySelector("source")).toBeNull();
    expect(root?.querySelector("a.badge")).toBeNull();
  });

  it.each([
    ["its switch", { iosInterstitial: false }, false],
    ["constructable stylesheets", {}, true],
  ])("shows no interstitial without %s", async (_case, changes, noSheets) => {
    if (noSheets)
      Reflect.deleteProperty(ShadowRoot.prototype, "adoptedStyleSheets");
    await arrive(agents.iPhone, respond(changes));
    expect(interstitial()).toBeNull();
  });

  it.each([agents.android, agents.iPhone])(
    'turns the behavior off on a page with data-mobile="off" (%s)',
    async (agent) => {
      const { replace } = await arrive(agent, respond(), { mobile: "off" });
      expect(replace).not.toHaveBeenCalled();
      expect(interstitial()).toBeNull();
      expect(document.cookie).toContain("refref_handle=hdl_phone");
    },
  );

  it.each([
    ["com.acme.beta", "com.acme.beta"],
    ["acme", "com.acme.app"],
    ["com.acme.app; x=1", "com.acme.app"],
  ])(
    "takes data-play-package %j and ignores an invalid one",
    async (playPackage, expected) => {
      const { replace } = await arrive(agents.android, respond(), {
        playPackage,
      });
      expect(replace).toHaveBeenCalledExactlyOnceWith(playUrl(expected));
    },
  );

  it.each([
    [" 987 ", "987"],
    ["id987", "1234567890"],
  ])(
    "takes data-app-store-id %j and ignores an invalid one",
    async (appStoreId, expected) => {
      const { assign } = await arrive(agents.iPhone, respond(), {
        appStoreId,
      });
      button("Open the App Store").click();
      await vi.waitFor(() =>
        expect(assign).toHaveBeenCalledExactlyOnceWith(
          `https://apps.apple.com/app/id${expected}`,
        ),
      );
    },
  );
});
