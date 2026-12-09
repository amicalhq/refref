// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
// jsdom has no Web Animations API, and Base UI reads the running animations.
Reflect.set(Element.prototype, "getAnimations", () => []);

// The Better Auth client of core: one signed-in user of the Workspace Alpha,
// with the role of the test.
const member = vi.hoisted(() => ({ role: "owner" }));
const authClient = vi.hoisted(() => {
  const organizations = [
    {
      id: "ws_a",
      name: "Alpha",
      slug: "alpha",
      logo: null,
      createdAt: 0,
    },
  ];
  const session = {
    user: {
      id: "user-a",
      name: "Ada",
      email: "ada@example.test",
      emailVerified: true,
      image: null,
      lastActiveOrganizationId: "ws_a",
    },
    session: { activeOrganizationId: "ws_a" },
  };
  const sessionState = {
    data: session,
    error: null,
    isPending: false,
    isRefetching: false,
  };
  return {
    getSession: () => Promise.resolve({ data: session, error: null }),
    organization: {
      list: () => Promise.resolve({ data: organizations, error: null }),
      setActive: () => Promise.resolve({ data: null, error: null }),
      getActiveMemberRole: () => Promise.resolve({ role: member.role }),
    },
    useSession: () => sessionState,
    useListOrganizations: () => ({ data: organizations, isPending: false }),
    useActiveOrganization: () => ({
      data: organizations[0],
      isPending: false,
      isRefetching: false,
      refetch: () => {},
    }),
  };
});
vi.mock("../../lib/auth-client", () => ({ authClient }));

import { queryClient } from "../../lib/query-client";
import { App, createAppRouter } from "../../router";

const at = "2026-09-28T10:11:12.345Z";
const project = {
  id: "prj_acme",
  workspaceId: "ws_a",
  environment: "live",
  liveProjectId: null,
  name: "Acme",
  slug: "acme",
  logo: null,
  logoDark: null,
  icon: null,
  brandColor: null,
  url: "https://acme.example.test",
  playPackageName: null as string | null,
  appStoreId: null as string | null,
  androidRedirect: false,
  iosInterstitial: false,
  metadata: null,
  qualifyingEventTypes: ["signup", "purchase"],
  createdAt: at,
  updatedAt: at,
};
const withApp = {
  ...project,
  playPackageName: "com.acme.app",
  appStoreId: "1234567890",
  androidRedirect: true,
  iosInterstitial: true,
};

const projectPath = "/apps/v1/workspaces/ws_a/projects/prj_acme";
const mobileAppPath = `${projectPath}/mobile-app`;

/** Core: a handler for each `METHOD /apps/v1/...` route of the test. */
type Handler = (body: unknown) => unknown;
let core: Record<string, Handler> = {};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });
const urlOf = (input: URL | RequestInfo) =>
  new URL(input instanceof Request ? input.url : input);
const fetch = vi.fn((input: URL | RequestInfo, init?: RequestInit) => {
  const url = urlOf(input);
  const handler = core[`${init?.method ?? "GET"} ${url.pathname}`];
  const body: unknown =
    typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  if (!handler)
    return Promise.resolve(
      json(404, { error: { code: "NOT_FOUND", message: "Not found." } }),
    );
  const result = handler(body);
  return Promise.resolve(
    result instanceof Response ? result : json(200, result),
  );
});
/** The bodies that core received for `METHOD /apps/v1/...`. */
const bodies = (route: string) =>
  fetch.mock.calls.flatMap(([input, init]) =>
    `${init?.method ?? "GET"} ${urlOf(input).pathname}` === route &&
    typeof init?.body === "string"
      ? [JSON.parse(init.body) as unknown]
      : [],
  );

/** Core keeps the Project of the test, and a save changes it. */
function serve(stored: typeof project) {
  let current = stored;
  core[`GET ${projectPath}`] = () => ({
    ...current,
    counterpartId: "prj_acme_sandbox",
  });
  core[`PUT ${mobileAppPath}`] = (body) => {
    current = { ...current, ...(body as Partial<typeof project>) };
    return current;
  };
}

let root: Root | undefined;
let container: HTMLElement | undefined;
let router: ReturnType<typeof createAppRouter> | undefined;

async function open(path: string) {
  const created = createAppRouter(
    createMemoryHistory({ initialEntries: [path] }),
  );
  router = created;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root?.render(<App router={created} />));
}

/** Retries `check` until it passes, as the page loads. */
async function waitFor(check: () => void) {
  const deadline = Date.now() + 3000;
  for (;;) {
    try {
      check();
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
    }
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  }
}

// Toasts render outside the app container.
const text = () => document.body.textContent;
function find<Element extends HTMLElement>(selector: string): Element {
  const found = document.body.querySelector<Element>(selector);
  if (!found) throw new Error(`No ${selector}`);
  return found;
}
const packageInput = () => find<HTMLInputElement>("#playPackageName");
const storeIdInput = () => find<HTMLInputElement>("#appStoreId");
const androidSwitch = () =>
  find('[role="switch"][aria-labelledby="androidRedirect-label"]');
const iosSwitch = () =>
  find('[role="switch"][aria-labelledby="iosInterstitial-label"]');
const isOn = (element: HTMLElement) =>
  element.getAttribute("aria-checked") === "true";
const isDisabled = (element: HTMLElement) =>
  element.hasAttribute("data-disabled");
/** The Save button of the card; the other cards of the page have one too. */
function saveButton() {
  const found = [...document.body.querySelectorAll("button")].find(
    (element) => element.textContent.trim() === "Save mobile app",
  );
  if (!found) throw new Error("No Save mobile app button");
  return found;
}
const click = (element: HTMLElement) => act(() => element.click());
function enter(element: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeAll(() => {
  // jsdom has no media queries or resize observer; the sidebar and the
  // theme use them.
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.scrollTo = () => {};
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetch);
  queryClient.clear();
  member.role = "owner";
  core = {
    "GET /apps/v1/workspaces/ws_a/projects": () => [
      { ...project, sandbox: { id: "prj_acme_sandbox", slug: "acme-sandbox" } },
    ],
  };
  serve(project);
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container?.remove();
  vi.unstubAllGlobals();
});

describe("Mobile app settings", () => {
  it("shows a member the settings without change controls", async () => {
    member.role = "member";
    serve(withApp);
    await open("/ws_a/prj_acme/settings/general");
    await waitFor(() =>
      expect(text()).toContain(
        "Only a Workspace owner or admin can change the mobile app settings.",
      ),
    );
    expect(text()).toContain(
      "Your app reads it at first launch, and your backend identifies it at signup.",
    );
    expect(packageInput().value).toBe("com.acme.app");
    expect(packageInput().disabled).toBe(true);
    expect(storeIdInput().value).toBe("1234567890");
    expect(storeIdInput().disabled).toBe(true);
    expect(isOn(androidSwitch())).toBe(true);
    expect(isDisabled(androidSwitch())).toBe(true);
    expect(isOn(iosSwitch())).toBe(true);
    expect(isDisabled(iosSwitch())).toBe(true);
    expect(saveButton).toThrow();
  });

  // The router remounts a page when its params change (`defaultRemountDeps`).
  it("starts a new draft when the operator changes to the Sandbox with the same stored app", async () => {
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme_sandbox"] = () => ({
      ...project,
      id: "prj_acme_sandbox",
      environment: "sandbox",
      liveProjectId: "prj_acme",
      slug: "acme-sandbox",
      counterpartId: "prj_acme",
    });
    await open("/ws_a/prj_acme/settings/general");
    await waitFor(() => expect(packageInput().disabled).toBe(false));
    enter(packageInput(), "com.acme.app");
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    await act(async () => {
      router?.history.push("/ws_a/prj_acme_sandbox/settings/general");
      await Promise.resolve();
    });
    await waitFor(() => expect(packageInput().value).toBe(""));
    expect(saveButton().disabled).toBe(true);
    expect(bodies(`PUT ${mobileAppPath}`)).toEqual([]);
  });

  it("saves the package, the App Store ID, and both switches", async () => {
    await open("/ws_a/prj_acme/settings/general");
    await waitFor(() => expect(packageInput().disabled).toBe(false));
    expect(saveButton().disabled).toBe(true);
    enter(packageInput(), "com.acme.app");
    enter(storeIdInput(), "1234567890");
    await waitFor(() => expect(isDisabled(androidSwitch())).toBe(false));
    expect(isDisabled(iosSwitch())).toBe(false);
    click(androidSwitch());
    click(iosSwitch());
    await waitFor(() => expect(isOn(iosSwitch())).toBe(true));
    expect(isOn(androidSwitch())).toBe(true);
    click(saveButton());
    await waitFor(() =>
      expect(bodies(`PUT ${mobileAppPath}`)).toEqual([
        {
          playPackageName: "com.acme.app",
          appStoreId: "1234567890",
          androidRedirect: true,
          iosInterstitial: true,
        },
      ]),
    );
    await waitFor(() => expect(text()).toContain("Mobile app saved"));
    // The saved settings load again, so there is nothing to save.
    await waitFor(() => expect(saveButton().disabled).toBe(true));
    expect(packageInput().value).toBe("com.acme.app");
    expect(isOn(androidSwitch())).toBe(true);
  });

  it("keeps a switch disabled until its store has an identifier", async () => {
    await open("/ws_a/prj_acme/settings/general");
    await waitFor(() => expect(packageInput().disabled).toBe(false));
    expect(isDisabled(androidSwitch())).toBe(true);
    expect(isDisabled(iosSwitch())).toBe(true);
    expect(text()).toContain("Add the Google Play package first.");
    expect(text()).toContain("Add the App Store ID first.");

    enter(packageInput(), "com.acme.app");
    await waitFor(() => expect(isDisabled(androidSwitch())).toBe(false));
    expect(isDisabled(iosSwitch())).toBe(true);
    enter(storeIdInput(), "id123");
    await waitFor(() =>
      expect(text()).toContain("Enter the digits of the App Store ID"),
    );
    expect(isDisabled(iosSwitch())).toBe(true);
  });

  it("shows the error of an invalid package and sends nothing", async () => {
    await open("/ws_a/prj_acme/settings/general");
    await waitFor(() => expect(packageInput().disabled).toBe(false));
    enter(packageInput(), "acme");
    await waitFor(() =>
      expect(text()).toContain("Enter a package such as com.acme.app"),
    );
    expect(packageInput().getAttribute("aria-invalid")).toBe("true");
    expect(isDisabled(androidSwitch())).toBe(true);
    expect(saveButton().disabled).toBe(true);
    click(saveButton());
    expect(bodies(`PUT ${mobileAppPath}`)).toEqual([]);
  });

  it("turns a switch off when its identifier is cleared, and sends null", async () => {
    serve(withApp);
    await open("/ws_a/prj_acme/settings/general");
    await waitFor(() => expect(packageInput().disabled).toBe(false));
    expect(isOn(androidSwitch())).toBe(true);
    expect(isOn(iosSwitch())).toBe(true);

    enter(packageInput(), "");
    await waitFor(() => expect(isOn(androidSwitch())).toBe(false));
    expect(isDisabled(androidSwitch())).toBe(true);
    expect(isOn(iosSwitch())).toBe(true);
    enter(storeIdInput(), "");
    await waitFor(() => expect(isOn(iosSwitch())).toBe(false));
    expect(isDisabled(iosSwitch())).toBe(true);

    click(saveButton());
    await waitFor(() =>
      expect(bodies(`PUT ${mobileAppPath}`)).toEqual([
        {
          playPackageName: null,
          appStoreId: null,
          androidRedirect: false,
          iosInterstitial: false,
        },
      ]),
    );
  });
});
