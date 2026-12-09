// @vitest-environment jsdom
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryHistory, isRedirect } from "@tanstack/react-router";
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

// The Better Auth client of core, with the state of one signed-in user.
const auth = vi.hoisted(() => {
  const organizations = [
    {
      id: "ws_a",
      name: "Alpha",
      slug: "alpha",
      logo: null,
      createdAt: 0,
    },
    { id: "ws_b", name: "Beta", slug: "beta", logo: null, createdAt: 0 },
  ];
  const state = {
    signedIn: true,
    userId: "user-a",
    activeOrganizationId: "ws_a" as string | null,
    lastActiveOrganizationId: null as string | null,
    role: "owner",
  };
  const session = () =>
    state.signedIn
      ? {
          user: {
            id: state.userId,
            name: "Ada",
            email: "ada@example.test",
            emailVerified: true,
            image: null,
            lastActiveOrganizationId: state.lastActiveOrganizationId,
          },
          session: { activeOrganizationId: state.activeOrganizationId },
        }
      : null;
  // A store, so that the session hooks render again after a change.
  const listeners = new Set<() => void>();
  let snapshot = {
    data: session(),
    error: null,
    isPending: false,
    isRefetching: false,
  };
  const notify = () => {
    snapshot = { ...snapshot, data: session() };
    listeners.forEach((listener) => listener());
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  return {
    state,
    organizations,
    notify,
    subscribe,
    snapshot: () => snapshot,
    setActive: (organizationId: string) => {
      state.activeOrganizationId = organizationId;
      state.lastActiveOrganizationId = organizationId;
      notify();
    },
  };
});

const authClient = vi.hoisted(() => ({
  getSession: vi.fn(),
  organization: {
    list: vi.fn(),
    setActive: vi.fn(),
    getActiveMemberRole: vi.fn(),
  },
  apiKey: { list: vi.fn(), create: vi.fn(), delete: vi.fn() },
  useSession: vi.fn(),
  useListOrganizations: vi.fn(),
  useActiveOrganization: vi.fn(),
}));
vi.mock("./lib/auth-client", () => ({ authClient }));
// The routes start to load the better-auth-ui cards, a large module, and no
// test here waits for it. A load that ends after the last test fails the run.
vi.mock("./components/settings/better-auth-cards", () => ({
  WorkspaceGeneralCards: () => <p>Workspace general cards</p>,
  WorkspaceMembersCards: () => <p>Workspace members cards</p>,
  ProfileCards: () => <p>Profile cards</p>,
}));

import { appsV1Prefix, consoleRoutes } from "@refref/api-contracts/apps/v1";
import { queryClient } from "./lib/query-client";
import { App, createAppRouter } from "./router";
import { Route as signedInRoute } from "./routes/_app";

const core = "http://localhost:3004";
const at = "2026-09-28T10:11:12.345Z";
const project = (slug: string, name: string) => ({
  id: `prj_${slug}`,
  workspaceId: "ws_a",
  environment: "live",
  liveProjectId: null,
  name,
  slug,
  logo: null,
  logoDark: null,
  icon: null,
  brandColor: null,
  url: `https://${slug}.example.test`,
  playPackageName: null,
  appStoreId: null,
  androidRedirect: false,
  iosInterstitial: false,
  metadata: null,
  qualifyingEventTypes: ["signup", "purchase"],
  createdAt: at,
  updatedAt: at,
});
/** The Projects of each Workspace, as core lists them. */
const projects: Record<string, ReturnType<typeof project>[]> = {};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status });
/** The URL of a fetch call. */
const urlOf = (input: URL | RequestInfo) =>
  new URL(input instanceof Request ? input.url : input);
const projectsPath = `${appsV1Prefix}${consoleRoutes["project.getAll"].path}`;
/**
 * Core: the Console routes of the shell. The path names the Workspace, and
 * core refuses one of which the user is not a member.
 */
const fetch = vi.fn(async (input: URL | RequestInfo) => {
  const url = urlOf(input);
  const workspaceId = /^\/apps\/v1\/workspaces\/([^/]+)/.exec(
    url.pathname,
  )?.[1];
  if (!auth.organizations.some(({ id }) => id === workspaceId))
    return json(404, {
      error: { code: "NOT_FOUND", message: "Workspace not found." },
    });
  const inWorkspace = projects[workspaceId ?? ""] ?? [];
  if (url.pathname === projectsPath.replace(":workspaceId", workspaceId ?? ""))
    return json(
      200,
      inWorkspace.map((live) => ({
        ...live,
        sandbox: { id: `${live.id}_sandbox`, slug: `${live.slug}-sandbox` },
      })),
    );
  const id = /\/projects\/([^/]+)/.exec(url.pathname)?.[1];
  const found = inWorkspace.find((candidate) => candidate.id === id);
  if (!found)
    return json(404, {
      error: { code: "NOT_FOUND", message: "Project not found." },
    });
  if (url.pathname.endsWith("/secrets"))
    return auth.state.role === "member"
      ? json(403, {
          error: {
            code: "FORBIDDEN",
            message: "Workspace owner or admin required.",
          },
        })
      : json(200, { clientId: "client-a", clientSecret: "secret-a" });
  return json(200, { ...found, counterpartId: `${found.id}_sandbox` });
});

let root: Root | undefined;
let container: HTMLElement | undefined;

/** Opens `path` in the webapp, as a page load does. */
async function open(path: string) {
  const router = createAppRouter(
    createMemoryHistory({ initialEntries: [path] }),
  );
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root?.render(<App router={router} />));
  return router;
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

const text = () => container?.textContent;
const inputs = () =>
  [...(container?.querySelectorAll("input") ?? [])].map((input) => input.value);
const consoleRequests = () =>
  fetch.mock.calls.map(([input]) => urlOf(input).pathname);

beforeAll(() => {
  // jsdom has no media queries; the sidebar and the theme read them.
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
  // The router scrolls to the top after each navigation.
  window.scrollTo = () => {};
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetch);
  queryClient.clear();
  Object.assign(auth.state, {
    signedIn: true,
    userId: "user-a",
    activeOrganizationId: "ws_a",
    lastActiveOrganizationId: null,
    role: "owner",
  });
  auth.notify();
  projects["ws_a"] = [project("acme", "Acme"), project("zeta", "Zeta")];
  projects["ws_b"] = [project("beta", "Beta project")];

  authClient.getSession.mockImplementation(async () => ({
    data: auth.snapshot().data,
    error: null,
  }));
  authClient.organization.list.mockResolvedValue({
    data: auth.organizations,
    error: null,
  });
  authClient.organization.setActive.mockImplementation(
    async ({ organizationId }: { organizationId: string }) => {
      auth.setActive(organizationId);
      return { data: null, error: null };
    },
  );
  authClient.useSession.mockImplementation(() =>
    useSyncExternalStore(auth.subscribe, auth.snapshot),
  );
  authClient.organization.getActiveMemberRole.mockImplementation(() =>
    Promise.resolve({ role: auth.state.role }),
  );
  authClient.useListOrganizations.mockImplementation(() => ({
    data: auth.organizations,
    isPending: false,
  }));
  authClient.useActiveOrganization.mockImplementation(() => {
    const { data } = useSyncExternalStore(auth.subscribe, auth.snapshot);
    return {
      data: auth.organizations.find(
        ({ id }) => id === data?.session.activeOrganizationId,
      ),
      isPending: false,
      isRefetching: false,
      refetch: () => {},
    };
  });
  authClient.apiKey.list.mockResolvedValue({ apiKeys: [] });
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container?.remove();
  vi.unstubAllGlobals();
});

/** jsdom cannot open another page, so the test records it. */
function stubPageLoads(href: string) {
  const assign = vi.fn();
  vi.stubGlobal("location", { href, origin: new URL(href).origin, assign });
  return assign;
}

describe("session guard and bootstrap", () => {
  it("sends a signed-out user to the auth app sign-in with the requested URL", async () => {
    auth.state.signedIn = false;
    auth.notify();
    const beforeLoad = signedInRoute.options.beforeLoad;
    if (!beforeLoad) throw new Error("The signed-in layout has no guard");
    const redirect: unknown = await Promise.resolve(
      beforeLoad({
        context: { queryClient },
        location: {
          href: "/ws_a/prj_acme/referrers?page=2",
          pathname: "/ws_a/prj_acme/referrers",
        },
      } as unknown as Parameters<typeof beforeLoad>[0]),
    ).catch((error: unknown) => error);
    expect(isRedirect(redirect) && redirect.options.href).toBe(
      `http://localhost:3006/sign-in?redirectTo=${encodeURIComponent(
        `${window.location.origin}/ws_a/prj_acme/referrers?page=2`,
      )}`,
    );
  });

  it("opens the last-used Workspace from the root, active before the first Console request", async () => {
    auth.state.activeOrganizationId = null;
    auth.state.lastActiveOrganizationId = "ws_b";
    auth.notify();
    const router = await open("/");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/ws_b/prj_beta/home"),
    );
    expect(authClient.organization.setActive).toHaveBeenCalledWith({
      organizationId: "ws_b",
    });
    const setActiveOrder =
      authClient.organization.setActive.mock.invocationCallOrder[0] ?? 0;
    expect(fetch.mock.invocationCallOrder[0]).toBeGreaterThan(setActiveOrder);
  });

  it("stays on the page when another tab makes another Workspace active", async () => {
    const router = await open("/ws_a/projects");
    await waitFor(() => expect(text()).toContain("Zeta"));
    await act(async () => {
      await authClient.organization.setActive({
        organizationId: "ws_b",
      });
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(router.state.location.pathname).toBe("/ws_a/projects");
    expect(text()).toContain("Zeta");
    expect(
      consoleRequests().every((path) =>
        path.startsWith("/apps/v1/workspaces/ws_a/"),
      ),
    ).toBe(true);
  });

  it("show the not-found view for a Workspace the user has left, and request nothing in it", async () => {
    authClient.organization.list.mockResolvedValue({
      data: auth.organizations.filter(({ id }) => id !== "ws_a"),
      error: null,
    });
    await open("/ws_a/prj_acme/home");
    await waitFor(() =>
      expect(text()).toContain("This page could not be found."),
    );
    expect(consoleRequests()).toEqual([]);
    expect(authClient.organization.setActive).not.toHaveBeenCalledWith({
      organizationId: "ws_a",
    });
  });

  it("opens sign-in with the current URL when the session ends elsewhere", async () => {
    await open("/ws_a/projects");
    await waitFor(() => expect(text()).toContain("Zeta"));
    const page = "http://localhost:3000/ws_a/projects";
    const assign = stubPageLoads(page);
    act(() => {
      auth.state.signedIn = false;
      auth.notify();
    });
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith(
        `http://localhost:3006/sign-in?redirectTo=${encodeURIComponent(page)}`,
      ),
    );
  });

  it("loads the root again when another user of the same Workspace signs in", async () => {
    await open("/ws_a/projects");
    await waitFor(() => expect(text()).toContain("Zeta"));
    const assign = stubPageLoads("http://localhost:3000/ws_a/projects");
    act(() => {
      auth.state.userId = "user-b";
      auth.notify();
    });
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
    expect(assign).toHaveBeenCalledOnce();
  });
});

describe("Console root", () => {
  it("opens the Home of the default Project of the last-used Workspace", async () => {
    const router = await open("/");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/ws_a/prj_acme/home"),
    );
  });

  it("opens the first Workspace when the last-used one is gone", async () => {
    auth.state.activeOrganizationId = "workspace-gone";
    auth.state.lastActiveOrganizationId = "workspace-gone";
    auth.notify();
    const router = await open("/");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/ws_a/prj_acme/home"),
    );
  });

  it("opens the Projects page of a Workspace without a Project", async () => {
    projects["ws_a"] = [];
    const router = await open("/");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/ws_a/projects"),
    );
    await waitFor(() => expect(text()).toContain("Set up your first Project"));
  });

  it("opens the no-Workspace page for a user without a Workspace", async () => {
    authClient.organization.list.mockResolvedValue({ data: [], error: null });
    const router = await open("/");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/no-workspace"),
    );
    await waitFor(() =>
      expect(text()).toContain("Your Workspace is not ready"),
    );
    expect(consoleRequests()).toEqual([]);
  });

  it("opens the default Project of a Workspace URL", async () => {
    const router = await open("/ws_b");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/ws_b/prj_beta/home"),
    );
  });

  it("opens the Project's Home from a Project URL", async () => {
    const router = await open("/ws_a/prj_acme");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/ws_a/prj_acme/home"),
    );
  });
});

describe("Projects page", () => {
  it("lists the Projects of the Workspace of the URL, and an owner can create one", async () => {
    await open("/ws_a/projects");
    await waitFor(() => expect(text()).toContain("Zeta"));
    expect(text()).toContain("https://acme.example.test · acme");
    expect(text()).toContain("Create Project");
    expect(fetch).toHaveBeenCalledWith(
      new URL(`${core}/apps/v1/workspaces/ws_a/projects`),
      expect.objectContaining({ method: "GET", credentials: "include" }),
    );
  });

  it("lists the Projects of another Workspace of the user", async () => {
    await open("/ws_b/projects");
    await waitFor(() => expect(text()).toContain("Beta project"));
    expect(text()).not.toContain("Zeta");
    expect(consoleRequests()).toContain("/apps/v1/workspaces/ws_b/projects");
  });

  it("hides Project creation from a member", async () => {
    auth.state.role = "member";
    await open("/ws_a/projects");
    await waitFor(() => expect(text()).toContain("Zeta"));
    expect(text()).not.toContain("Create Project");
  });
});

describe("Project routes", () => {
  it("show the not-found view for a Project of another Workspace", async () => {
    await open("/ws_a/prj_beta/settings/general");
    await waitFor(() =>
      expect(text()).toContain("This page could not be found."),
    );
    expect(authClient.organization.setActive).not.toHaveBeenCalled();
    expect(auth.state.activeOrganizationId).toBe("ws_a");
  });

  it("show the not-found view for a Project slug instead of its ID", async () => {
    await open("/ws_a/acme/home");
    await waitFor(() =>
      expect(text()).toContain("This page could not be found."),
    );
    expect(consoleRequests()).toContain(
      "/apps/v1/workspaces/ws_a/projects/acme",
    );
  });

  it("show the Project name, URL, and referral events in the general settings", async () => {
    await open("/ws_a/prj_acme/settings/general");
    await waitFor(() =>
      expect(inputs().slice(0, 2)).toEqual([
        "Acme",
        "https://acme.example.test",
      ]),
    );
    expect(
      [
        ...(container?.querySelectorAll(
          "[role='checkbox'][aria-checked='true']",
        ) ?? []),
      ].map((box) => box.getAttribute("aria-label")),
    ).toEqual(["signup", "purchase"]);
  });

  it("show the Project secrets to an owner", async () => {
    await open("/ws_a/prj_acme/settings/secrets");
    await waitFor(() => expect(inputs()).toEqual(["client-a", "secret-a"]));
  });

  it("do not request the Project secrets for a member", async () => {
    auth.state.role = "member";
    await open("/ws_a/prj_acme/settings/secrets");
    await waitFor(() =>
      expect(text()).toContain(
        "Only a Workspace owner or admin can view Project credentials.",
      ),
    );
    expect(consoleRequests()).toContain(
      "/apps/v1/workspaces/ws_a/projects/prj_acme",
    );
    expect(consoleRequests()).not.toContain(
      "/apps/v1/workspaces/ws_a/projects/prj_acme/secrets",
    );
  });
});

describe("Workspace without a Project", () => {
  it("tells a member who can create a Project", async () => {
    projects["ws_a"] = [];
    auth.state.role = "member";
    const router = await open("/ws_a");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/ws_a/projects"),
    );
    await waitFor(() =>
      expect(text()).toContain(
        "Only a Workspace owner or admin can create one.",
      ),
    );
    expect(text()).not.toContain("Create Project");
  });
});

describe("Workspace API keys", () => {
  it("list the keys of the Workspace of the URL for an owner", async () => {
    await open("/ws_a/settings/api-keys");
    await waitFor(() => expect(text()).toContain("No API keys yet"));
    expect(authClient.apiKey.list).toHaveBeenCalledWith({
      query: { organizationId: "ws_a" },
      fetchOptions: { throw: true },
    });
  });

  it("are not listed for a member", async () => {
    auth.state.role = "member";
    await open("/ws_a/settings/api-keys");
    await waitFor(() =>
      expect(text()).toContain(
        "Only a Workspace owner or admin can manage API keys",
      ),
    );
    expect(authClient.apiKey.list).not.toHaveBeenCalled();
  });
});

describe("Workspace URL", () => {
  it("makes the Workspace of the URL the last-used one", async () => {
    await open("/ws_b/prj_beta/home");
    await waitFor(() =>
      expect(authClient.organization.setActive).toHaveBeenCalledWith({
        organizationId: "ws_b",
      }),
    );
    expect(auth.state.lastActiveOrganizationId).toBe("ws_b");
  });

  it("does not set the Workspace active again when it is the last-used one", async () => {
    await open("/ws_a/prj_acme/home");
    await waitFor(() => expect(consoleRequests().length).toBeGreaterThan(0));
    expect(authClient.organization.setActive).not.toHaveBeenCalled();
  });

  it("show the Workspace API keys of the URL's Workspace after setting it active", async () => {
    await open("/ws_b/settings/api-keys");
    await waitFor(() =>
      expect(authClient.apiKey.list).toHaveBeenCalledWith({
        query: { organizationId: "ws_b" },
        fetchOptions: { throw: true },
      }),
    );
  });

  it.each([
    "/ws_zeta",
    "/ws_zeta/prj_acme/home",
    "/ws_zeta/settings/members",
    // A Workspace slug names no Workspace in a URL.
    "/alpha",
    "/alpha/settings/members",
  ])(
    "show the not-found view for the unknown Workspace ID of %s",
    async (path) => {
      await open(path);
      await waitFor(() =>
        expect(text()).toContain("This page could not be found."),
      );
      expect(consoleRequests()).toEqual([]);
      expect(authClient.organization.setActive).not.toHaveBeenCalled();
    },
  );

  it("opens a Workspace made after the page loaded", async () => {
    const before = [...auth.organizations];
    auth.organizations.push({
      id: "ws_c",
      name: "Gamma",
      slug: "gamma",
      logo: null,
      createdAt: 0,
    });
    try {
      authClient.organization.list
        .mockResolvedValueOnce({ data: before, error: null })
        .mockResolvedValue({ data: auth.organizations, error: null });
      projects["ws_c"] = [project("gamma", "Gamma project")];
      const router = await open("/ws_c");
      await waitFor(() =>
        expect(router.state.location.pathname).toBe("/ws_c/prj_gamma/home"),
      );
      expect(authClient.organization.list).toHaveBeenCalledTimes(2);
    } finally {
      auth.organizations.splice(before.length);
    }
  });
});

describe("settings", () => {
  it("opens the profile from /settings", async () => {
    const router = await open("/settings");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/settings/account/profile"),
    );
    await waitFor(() => expect(text()).toContain("Profile cards"));
  });
});
