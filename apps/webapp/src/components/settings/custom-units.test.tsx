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
  qualifyingEventTypes: ["signup", "purchase"],
  createdAt: at,
  updatedAt: at,
};
const unit = (
  key: string,
  name: string,
  namePlural: string,
  usage: { ruleCount: number; programCount: number },
  archivedAt: string | null = null,
) => ({
  id: `unit-${key}`,
  projectId: "prj_acme",
  createdAt: at,
  updatedAt: at,
  key,
  name,
  namePlural,
  archivedAt,
  ...usage,
});
const storage = unit("storage_mb", "MB of storage", "MB of storage", {
  ruleCount: 2,
  programCount: 1,
});
const seats = unit("seats", "seat", "seats", { ruleCount: 0, programCount: 0 });
const legacy = unit(
  "legacy_credits",
  "legacy credit",
  "legacy credits",
  { ruleCount: 1, programCount: 1 },
  at,
);

const unitsPath = "/apps/v1/workspaces/ws_a/projects/prj_acme/custom-units";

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

// Dialogs, menus, and toasts render outside the app container.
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
const button = (label: string) => find<HTMLButtonElement>("button", label);
const menuItem = (label: string) => find('[role="menuitem"]', label);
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
function submit(element: HTMLElement) {
  const form = element.closest("form");
  if (!form) throw new Error("No form");
  act(() => {
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
}
/** The row of the units table that shows `name`. */
const row = (name: string) => {
  const found = [...document.body.querySelectorAll("tr")].find((tr) =>
    tr.textContent.includes(name),
  );
  if (!found) throw new Error(`No row ${name}`);
  return found;
};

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
  Element.prototype.scrollIntoView = () => {};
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
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme": () => ({
      ...project,
      counterpartId: "prj_acme_sandbox",
    }),
    [`GET ${unitsPath}`]: () => [storage, seats, legacy],
  };
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container?.remove();
  vi.unstubAllGlobals();
});

describe("Custom units settings", () => {
  it("lists the units with their plural, key, use, and status", async () => {
    await open("/ws_a/prj_acme/settings/custom-units");
    await waitFor(() => expect(text()).toContain("MB of storage"));
    expect(find("a", "Custom units").getAttribute("href")).toBe(
      "/ws_a/prj_acme/settings/custom-units",
    );
    expect(text()).toContain("All Programs of this Project share these units");
    expect(row("storage_mb").textContent).toContain("2 rules in 1 Program");
    expect(row("storage_mb").textContent).toContain("Active");
    expect(row("seats").textContent).toContain("Not used");
    expect(row("seats").textContent).toContain("seat");
    expect(row("legacy_credits").textContent).toContain("Archived");
    expect(row("legacy_credits").textContent).not.toContain("Active");
  });

  it("adds a unit with a key from its name, and the plural it is given", async () => {
    core[`POST ${unitsPath}`] = () =>
      unit("api_call", "API call", "API calls", {
        ruleCount: 0,
        programCount: 0,
      });
    await open("/ws_a/prj_acme/settings/custom-units");
    await waitFor(() => expect(text()).toContain("Add unit"));
    click(button("Add unit"));
    await waitFor(() => expect(text()).toContain("Add a custom unit"));
    enter(find<HTMLInputElement>('input[name="name"]'), "API call");
    enter(find<HTMLInputElement>('input[name="namePlural"]'), "API calls");
    submit(find('input[name="name"]'));
    await waitFor(() =>
      expect(bodies(`POST ${unitsPath}`)).toEqual([
        { key: "api_call", name: "API call", namePlural: "API calls" },
      ]),
    );
    await waitFor(() => expect(text()).toContain("API call added"));
  });

  it("sends a key typed under Advanced, and no plural when it is empty", async () => {
    core[`POST ${unitsPath}`] = () =>
      unit("storage_gb", "GB of storage", "GB of storage", {
        ruleCount: 0,
        programCount: 0,
      });
    await open("/ws_a/prj_acme/settings/custom-units");
    await waitFor(() => expect(text()).toContain("Add unit"));
    click(button("Add unit"));
    await waitFor(() => expect(text()).toContain("Add a custom unit"));
    enter(find<HTMLInputElement>('input[name="name"]'), "GB of storage");
    click(button("Advanced"));
    await waitFor(() =>
      expect(find<HTMLInputElement>('input[name="key"]').value).toBe(
        "gb_of_storage",
      ),
    );
    enter(find<HTMLInputElement>('input[name="key"]'), "9gb");
    expect(text()).toContain("The key needs a lowercase letter first");
    expect(
      find<HTMLButtonElement>('[role="dialog"] button', "Add unit").disabled,
    ).toBe(true);
    enter(find<HTMLInputElement>('input[name="key"]'), "storage_gb");
    submit(find('input[name="name"]'));
    await waitFor(() =>
      expect(bodies(`POST ${unitsPath}`)).toEqual([
        { key: "storage_gb", name: "GB of storage" },
      ]),
    );
  });

  it("archives and restores a unit, and allows no delete of a used unit", async () => {
    core[`PATCH ${unitsPath}/storage_mb`] = () => ({
      ...storage,
      archivedAt: at,
    });
    core[`PATCH ${unitsPath}/legacy_credits`] = () => ({
      ...legacy,
      archivedAt: null,
    });
    await open("/ws_a/prj_acme/settings/custom-units");
    await waitFor(() =>
      click(find('button[aria-label="Actions for MB of storage"]')),
    );
    await waitFor(() => expect(text()).toContain("Archive"));
    expect(menuItem("Delete").getAttribute("aria-disabled")).toBe("true");
    expect(text()).toContain(
      "A unit in use cannot be deleted; archive it instead.",
    );
    click(menuItem("Archive"));
    await waitFor(() =>
      expect(bodies(`PATCH ${unitsPath}/storage_mb`)).toEqual([
        { archived: true },
      ]),
    );
    click(find('button[aria-label="Actions for legacy credit"]'));
    await waitFor(() => expect(text()).toContain("Restore"));
    click(menuItem("Restore"));
    await waitFor(() =>
      expect(bodies(`PATCH ${unitsPath}/legacy_credits`)).toEqual([
        { archived: false },
      ]),
    );
  });

  it("renames a unit, and its plural follows a name that had no plural", async () => {
    core[`PATCH ${unitsPath}/storage_mb`] = () => ({
      ...storage,
      name: "GB of storage",
      namePlural: "GB of storage",
    });
    await open("/ws_a/prj_acme/settings/custom-units");
    await waitFor(() =>
      click(find('button[aria-label="Actions for MB of storage"]')),
    );
    await waitFor(() => expect(text()).toContain("Rename"));
    click(menuItem("Rename"));
    await waitFor(() => expect(text()).toContain("Rename MB of storage"));
    enter(find<HTMLInputElement>('input[name="name"]'), "GB of storage");
    submit(find('input[name="name"]'));
    await waitFor(() =>
      expect(bodies(`PATCH ${unitsPath}/storage_mb`)).toEqual([
        { name: "GB of storage", namePlural: "GB of storage" },
      ]),
    );
    await waitFor(() => expect(text()).toContain("Unit renamed"));
  });

  it("shows the message of core when it refuses a delete", async () => {
    core[`POST ${unitsPath}/seats/remove`] = () =>
      json(409, {
        error: {
          code: "CONFLICT",
          message: 'Rules use the custom unit "seats". Archive it instead.',
        },
      });
    await open("/ws_a/prj_acme/settings/custom-units");
    await waitFor(() => click(find('button[aria-label="Actions for seat"]')));
    await waitFor(() => expect(text()).toContain("Delete"));
    click(menuItem("Delete"));
    await waitFor(() => expect(text()).toContain("Delete seat?"));
    click(button("Delete unit"));
    await waitFor(() =>
      expect(text()).toContain(
        'Rules use the custom unit "seats". Archive it instead.',
      ),
    );
    expect(bodies(`POST ${unitsPath}/seats/remove`)).toEqual([{}]);
  });

  it("shows a member the list without actions", async () => {
    member.role = "member";
    await open("/ws_a/prj_acme/settings/custom-units");
    await waitFor(() =>
      expect(text()).toContain(
        "Only a Workspace owner or admin can change custom units.",
      ),
    );
    expect(text()).toContain("MB of storage");
    expect(text()).not.toContain("Add unit");
    expect(
      document.querySelector('button[aria-label^="Actions for"]'),
    ).toBeNull();
  });

  it("offers an owner the first unit when the Project has none", async () => {
    core[`GET ${unitsPath}`] = () => [];
    await open("/ws_a/prj_acme/settings/custom-units");
    await waitFor(() => expect(text()).toContain("No custom units yet"));
    expect(button("Add unit")).toBeDefined();
  });
});
