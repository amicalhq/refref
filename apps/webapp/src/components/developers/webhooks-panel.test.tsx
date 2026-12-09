// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryHistory } from "@tanstack/react-router";
import { webhookEventTypes } from "@refref/types";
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

// The Better Auth client of core: one signed-in user of Workspace Alpha,
// whose role each test sets.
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
    $fetch: () => Promise.resolve({ data: [], error: null }),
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

const at = "2026-10-01T10:11:12.345Z";
const record = (id: string) => ({
  id,
  projectId: "prj_acme",
  createdAt: at,
  updatedAt: at,
});
const project = {
  ...record("prj_acme"),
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
};
const endpoint = {
  ...record("endpoint-a"),
  url: "https://acme.example.test/hooks/refref",
  description: "Grants storage",
  eventTypes: ["reward.earned", "reward.voided"],
  apiVersion: "2026-10-04",
  fulfillmentMode: "on_delivery",
  enabled: true,
};
const delivery = (id: string, state: string) => ({
  ...record(id),
  endpointId: "endpoint-a",
  eventId: `event-${id}`,
  eventType: "reward.earned",
  subjectId: "reward-a",
  state,
  attemptCount: state === "failed" ? 80 : 1,
  nextAttemptAt: at,
  lastAttemptAt: at,
  lastStatusCode: state === "failed" ? 500 : 200,
  lastError: state === "failed" ? "Internal error" : null,
});

const projectPath = "/apps/v1/workspaces/ws_a/projects/prj_acme";
/** Core: a handler for each `METHOD path` of the test; it returns the body. */
let core: Record<string, (body: unknown) => unknown> = {};
const urlOf = (input: URL | RequestInfo) =>
  new URL(input instanceof Request ? input.url : input);
const fetch = vi.fn((input: URL | RequestInfo, init?: RequestInit) => {
  const url = urlOf(input);
  const handler = core[`${init?.method ?? "GET"} ${url.pathname}`];
  const body: unknown =
    typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  return Promise.resolve(
    handler
      ? new Response(JSON.stringify(handler(body)), { status: 200 })
      : new Response(
          JSON.stringify({
            error: { code: "NOT_FOUND", message: "Not found." },
          }),
          { status: 404 },
        ),
  );
});
/** The requests that core received for `METHOD path`. */
const requests = (route: string) =>
  fetch.mock.calls.flatMap(([input, init]) => {
    const url = urlOf(input);
    return `${init?.method ?? "GET"} ${url.pathname}` === route
      ? [
          {
            query: Object.fromEntries(url.searchParams),
            body: (typeof init?.body === "string"
              ? JSON.parse(init.body)
              : undefined) as unknown,
          },
        ]
      : [];
  });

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
const all = (selector: string) => [...document.body.querySelectorAll(selector)];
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
const secretField = () =>
  find<HTMLInputElement>("[role='dialog'] input[readonly]");
const openRowMenu = async () => {
  await waitFor(() =>
    expect(find(`[aria-label="Actions for ${endpoint.url}"]`)).toBeTruthy(),
  );
  click(find(`[aria-label="Actions for ${endpoint.url}"]`));
};

beforeAll(() => {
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
    [`GET ${projectPath}`]: () => ({
      ...project,
      counterpartId: "prj_acme_sandbox",
    }),
    [`GET ${projectPath}/webhooks`]: () => [endpoint],
    [`GET ${projectPath}/webhook-deliveries`]: () => [
      delivery("delivery-failed", "failed"),
      delivery("delivery-ok", "succeeded"),
      delivery("delivery-wait", "pending"),
    ],
  };
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container?.remove();
  vi.unstubAllGlobals();
});

describe("Webhooks", () => {
  it("list the endpoints, the signature format, and the deliveries", async () => {
    await open("/ws_a/prj_acme/developers?tab=webhooks");
    await waitFor(() => expect(text()).toContain(endpoint.url));
    expect(text()).toContain("Grants storage");
    expect(text()).toContain("reward.voided");
    expect(text()).toContain("On a 2xx answer");
    expect(text()).toContain("Enabled");
    expect(text()).toContain("2026-10-04");
    expect(text()).toContain(
      'webhook-signature: v1,<base64 HMAC-SHA256 of "<webhook-id>.<webhook-timestamp>.<raw body>">',
    );
    expect(text()).toContain("webhook-id: <event ID, the same on each retry>");
    expect(text()).toContain("Answer 202 Accepted to acknowledge a reward");
    await waitFor(() => expect(text()).toContain("event-delivery-failed"));
    expect(text()).toContain("Internal error");
  });

  it("show the secret of a new endpoint once", async () => {
    core[`POST ${projectPath}/webhooks`] = (body) => ({
      ...endpoint,
      ...(body as object),
      id: "endpoint-b",
      secret: "whsec_new",
    });
    await open("/ws_a/prj_acme/developers?tab=webhooks");
    await waitFor(() => expect(text()).toContain(endpoint.url));
    click(find("button", "Add endpoint"));
    await waitFor(() => expect(text()).toContain("reward.fulfilled"));
    // Every event type is selected by default.
    expect(
      all("[role='dialog'] [role='checkbox'][aria-checked='true']"),
    ).toHaveLength(webhookEventTypes.length);
    enter(
      find<HTMLInputElement>("[role='dialog'] input[name='url']"),
      "https://acme.example.test/hooks/new",
    );
    click(find("[role='dialog'] button[type='submit']"));
    await waitFor(() => expect(secretField().value).toBe("whsec_new"));
    expect(text()).toContain("RefRef shows it only once.");
    expect(requests(`POST ${projectPath}/webhooks`)[0]?.body).toEqual({
      url: "https://acme.example.test/hooks/new",
      description: null,
      eventTypes: [
        "participant.created",
        "referral.created",
        "referral.voided",
        "event.recorded",
        "reward.earned",
        "reward.voided",
        "reward.fulfilled",
        "reward.revoked",
      ],
      fulfillmentMode: "on_delivery",
    });
    click(find("button", "Done"));
    await waitFor(() =>
      expect(document.body.querySelector("[role='dialog']")).toBeNull(),
    );
    expect(document.body.innerHTML).not.toContain("whsec_new");
  });

  it("show the new secret after a rotation", async () => {
    core[`POST ${projectPath}/webhooks/endpoint-a/rotate-secret`] = () => ({
      ...endpoint,
      secret: "whsec_rotated",
    });
    await open("/ws_a/prj_acme/developers?tab=webhooks");
    await openRowMenu();
    await waitFor(() =>
      expect(find("[role='menuitem']", "Rotate secret")).toBeTruthy(),
    );
    click(find("[role='menuitem']", "Rotate secret"));
    // A rotation asks first: a second one in 24 hours ends the oldest secret.
    await waitFor(() => expect(text()).toContain("Rotate the signing secret?"));
    expect(
      requests(`POST ${projectPath}/webhooks/endpoint-a/rotate-secret`),
    ).toHaveLength(0);
    click(find("button", "Rotate secret"));
    await waitFor(() => expect(secretField().value).toBe("whsec_rotated"));
    expect(text()).toContain("New signing secret");
    expect(text()).toContain("The old secret keeps signing for 24 hours");
  });

  it("replay a delivery that is not pending", async () => {
    core[`POST ${projectPath}/webhook-deliveries/delivery-failed/resend`] =
      () => delivery("delivery-failed", "pending");
    await open("/ws_a/prj_acme/developers?tab=webhooks");
    await waitFor(() => expect(text()).toContain("event-delivery-wait"));
    const replay = all("button").filter(
      (element) => element.textContent.trim() === "Replay",
    );
    expect(replay.map((element) => element.getAttribute("aria-label"))).toEqual(
      [
        "Replay reward.earned delivery delivery-failed",
        "Replay reward.earned delivery delivery-ok",
      ],
    );
    click(find("button[aria-label$='delivery-failed']", "Replay"));
    await waitFor(() =>
      expect(
        requests(
          `POST ${projectPath}/webhook-deliveries/delivery-failed/resend`,
        ),
      ).toHaveLength(1),
    );
  });

  it("show the attempts of a delivery", async () => {
    core[`GET ${projectPath}/webhook-deliveries/delivery-failed/attempts`] =
      () => [
        {
          id: "attempt-2",
          deliveryId: "delivery-failed",
          attemptedAt: at,
          durationMs: 812,
          statusCode: null,
          error: "The endpoint did not answer in time.",
        },
        {
          id: "attempt-1",
          deliveryId: "delivery-failed",
          attemptedAt: at,
          durationMs: 95,
          statusCode: 500,
          error: "The endpoint answered 500.",
        },
      ];
    await open("/ws_a/prj_acme/developers?tab=webhooks");
    await waitFor(() => expect(text()).toContain("event-delivery-failed"));
    click(
      find(
        "button[aria-label='Attempts of reward.earned delivery delivery-failed']",
      ),
    );
    await waitFor(() => expect(text()).toContain("Delivery attempts"));
    await waitFor(() => expect(text()).toContain("812 ms"));
    expect(text()).toContain("The endpoint did not answer in time.");
    expect(text()).toContain("95 ms");
  });

  it("send a test event of the chosen type", async () => {
    core[`POST ${projectPath}/webhooks/endpoint-a/test`] = () => ({
      ok: true,
      statusCode: 204,
      error: null,
    });
    await open("/ws_a/prj_acme/developers?tab=webhooks");
    await openRowMenu();
    await waitFor(() =>
      expect(find("[role='menuitem']", "Send test event…")).toBeTruthy(),
    );
    click(find("[role='menuitem']", "Send test event…"));
    await waitFor(() => expect(text()).toContain("Send a test event"));
    click(find("[role='dialog'] [role='combobox']"));
    await waitFor(() =>
      expect(find("[role='option']", "reward.fulfilled")).toBeTruthy(),
    );
    click(find("[role='option']", "reward.fulfilled"));
    click(find("[role='dialog'] button", "Send test event"));
    await waitFor(() =>
      expect(requests(`POST ${projectPath}/webhooks/endpoint-a/test`)).toEqual([
        expect.objectContaining({ body: { eventType: "reward.fulfilled" } }),
      ]),
    );
  });

  it("filter the deliveries by state", async () => {
    await open("/ws_a/prj_acme/developers?tab=webhooks");
    await waitFor(() => expect(text()).toContain("event-delivery-wait"));
    click(find("[aria-label='State']"));
    await waitFor(() => expect(find("[role='option']", "Failed")).toBeTruthy());
    click(find("[role='option']", "Failed"));
    await waitFor(() =>
      expect(
        requests(`GET ${projectPath}/webhook-deliveries`).at(-1)?.query,
      ).toEqual({ offset: "0", state: "failed" }),
    );
  });

  it("show a member the endpoints and deliveries with no actions", async () => {
    member.role = "member";
    await open("/ws_a/prj_acme/developers?tab=webhooks");
    await waitFor(() => expect(text()).toContain("event-delivery-failed"));
    expect(text()).toContain(endpoint.url);
    expect(
      all("button").map((element) => element.textContent.trim()),
    ).not.toEqual(expect.arrayContaining(["Add endpoint"]));
    expect(all("[aria-label^='Actions for']")).toEqual([]);
    expect(all("button[aria-label^='Replay']")).toEqual([]);
  });
});
