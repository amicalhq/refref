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
  playPackageName: null,
  appStoreId: null,
  androidRedirect: false,
  iosInterstitial: false,
  metadata: null,
  qualifyingEventTypes: ["signup", "purchase", "custom_demo_booked"],
  createdAt: at,
  updatedAt: at,
};

const projectPath = "/apps/v1/workspaces/ws_a/projects/prj_acme";
const typesPath = `${projectPath}/qualifying-event-types`;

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

let root: Root | undefined;
let container: HTMLElement | undefined;

async function open(path: string) {
  const router = createAppRouter(
    createMemoryHistory({ initialEntries: [path] }),
  );
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root?.render(<App router={router} />));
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
function find<Element extends HTMLElement>(
  selector: string,
  label?: string,
): Element {
  const found = [...document.body.querySelectorAll<Element>(selector)].find(
    (element) => label === undefined || element.textContent.trim() === label,
  );
  if (!found) throw new Error(`No ${selector} ${label ?? ""}`);
  return found;
}
const checkbox = (type: string) =>
  find(`[role="checkbox"][aria-label="${type}"]`);
/** A button of the card; the other cards of the page have a Save too. */
function button(label: string) {
  const found = [
    ...(checkbox("signup").closest("form")?.querySelectorAll("button") ?? []),
  ].find((element) => element.textContent.trim() === label);
  if (!found) throw new Error(`No button ${label}`);
  return found;
}
/** The event types whose box is checked, in page order. */
const checked = () =>
  [
    ...document.body.querySelectorAll('[role="checkbox"][aria-checked="true"]'),
  ].map((box) => box.getAttribute("aria-label"));
const typeInput = () => find<HTMLInputElement>('input[name="customEventType"]');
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
    [`GET ${projectPath}`]: () => ({
      ...project,
      counterpartId: "prj_acme_sandbox",
    }),
  };
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container?.remove();
  vi.unstubAllGlobals();
});

describe("Referral events settings", () => {
  it("saves the events that start a referral, with a new custom event", async () => {
    core[`PUT ${typesPath}`] = (body) => ({ ...project, ...(body as object) });
    await open("/ws_a/prj_acme/settings/general");
    await waitFor(() =>
      expect(checked()).toEqual(["signup", "purchase", "custom_demo_booked"]),
    );
    expect(text()).toContain("The events that can start a referral.");
    expect(text()).toContain("The start of a subscription counts");
    // Nothing changed yet; the controls show once the role is known.
    await waitFor(() => expect(button("Save").disabled).toBe(true));

    click(checkbox("signup"));
    enter(typeInput(), "custom_trial_started");
    click(button("Add custom event"));
    await waitFor(() =>
      expect(checked()).toEqual([
        "purchase",
        "custom_demo_booked",
        "custom_trial_started",
      ]),
    );
    expect(typeInput().value).toBe("");
    // An unchecked built-in event stays in the list.
    expect(checkbox("signup").getAttribute("aria-checked")).toBe("false");
    click(button("Save"));
    await waitFor(() =>
      expect(bodies(`PUT ${typesPath}`)).toEqual([
        {
          qualifyingEventTypes: [
            "purchase",
            "custom_demo_booked",
            "custom_trial_started",
          ],
        },
      ]),
    );
    await waitFor(() => expect(text()).toContain("Referral events saved"));
  });

  it("refuses a custom event that is not custom_ and a name, and an empty list", async () => {
    await open("/ws_a/prj_acme/settings/general");
    await waitFor(() => expect(checked()).toHaveLength(3));
    await waitFor(() => expect(typeInput().disabled).toBe(false));
    enter(typeInput(), "demo booked");
    click(button("Add custom event"));
    await waitFor(() =>
      expect(text()).toContain(
        "Enter custom_ and a name, in lowercase letters, digits, and underscores.",
      ),
    );
    enter(typeInput(), "custom_");
    click(button("Add custom event"));
    expect(checked()).toHaveLength(3);

    click(checkbox("signup"));
    click(checkbox("purchase"));
    click(checkbox("custom_demo_booked"));
    await waitFor(() => expect(checked()).toEqual([]));
    expect(button("Save").disabled).toBe(true);
    expect(bodies(`PUT ${typesPath}`)).toEqual([]);
  });

  it("shows a member the events without change controls", async () => {
    member.role = "member";
    await open("/ws_a/prj_acme/settings/general");
    await waitFor(() =>
      expect(text()).toContain(
        "Only a Workspace owner or admin can change referral events.",
      ),
    );
    expect(checked()).toEqual(["signup", "purchase", "custom_demo_booked"]);
    expect(checkbox("signup").getAttribute("aria-disabled")).toBe("true");
    expect(document.querySelector('input[name="customEventType"]')).toBeNull();
    expect(() => button("Save")).toThrow();
  });
});

describe("Brand settings", () => {
  it("saves the brand color and logos, and an empty field removes one", async () => {
    core[`PATCH ${projectPath}`] = (body) => ({
      ...project,
      ...(body as object),
    });
    await open("/ws_a/prj_acme/settings/general");
    const field = (id: string) => find<HTMLInputElement>(`#${id}`);
    await waitFor(() => expect(field("brandColor").value).toBe(""));
    const save = () => find<HTMLButtonElement>("button", "Save brand");
    expect(save().disabled).toBe(true);
    enter(field("brandColor"), "teal");
    expect(text()).toContain("Enter a color as #rrggbb.");
    enter(field("brandColor"), "#0e7490");
    enter(field("logo"), "http://acme.example.test/logo.svg");
    expect(text()).toContain(
      "Enter an image address that starts with https://.",
    );
    expect(save().disabled).toBe(true);
    enter(field("logo"), "https://acme.example.test/logo.svg");
    click(save());
    await waitFor(() =>
      expect(bodies(`PATCH ${projectPath}`)).toEqual([
        {
          brandColor: "#0e7490",
          logo: "https://acme.example.test/logo.svg",
          logoDark: null,
          icon: null,
        },
      ]),
    );
    await waitFor(() => expect(text()).toContain("Brand saved"));
  });
});
