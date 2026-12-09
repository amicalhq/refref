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

// A build with its own API origin: the install snippets must show it.
vi.hoisted(() => vi.stubEnv("VITE_API_URL", "https://api.example.test"));

// The Better Auth client of core: one signed-in user, whose last-used
// Workspace is Alpha, and who is also a member of Bravo.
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
    {
      id: "ws_b",
      name: "Bravo",
      slug: "bravo",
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
  /**
   * A Better Auth client call: the data with `fetchOptions.throw`, else
   * `{ data, error }`.
   */
  const answer =
    <T, A extends object>(data: (input: Partial<A>) => T) =>
    (input: Partial<A> & { fetchOptions?: { throw?: boolean } } = {}) =>
      Promise.resolve(
        input.fetchOptions?.throw
          ? data(input)
          : { data: data(input), error: null },
      );
  return {
    getSession: answer(() => session),
    organization: {
      list: () => Promise.resolve({ data: organizations, error: null }),
      setActive: vi.fn<
        (input: {
          organizationId: string;
        }) => Promise<{ data: null; error: null }>
      >(() => Promise.resolve({ data: null, error: null })),
      getActiveMemberRole: () => Promise.resolve({ role: member.role }),
      // The Better Auth routes that the Better Auth UI Workspace cards call.
      getFullOrganization: answer(
        ({ query }: { query?: { organizationSlug?: string } }) => ({
          ...(organizations.find(
            (organization) => organization.slug === query?.organizationSlug,
          ) ?? organizations[0]),
          members: [],
          invitations: [],
        }),
      ),
      listMembers: vi.fn(
        answer(({ query }: { query?: { organizationId?: string } }) => ({
          members: [
            {
              id: "member-a",
              // The member row of the Workspace that the card asked for.
              organizationId: query?.organizationId ?? "ws_a",
              userId: "user-a",
              role: "owner",
              createdAt: new Date("2026-09-01T00:00:00.000Z"),
              user: session.user,
            },
          ],
          total: 1,
        })),
      ),
      listInvitations: answer(() => []),
      hasPermission: answer(() => ({ success: true, error: null })),
    },
    useSession: () => sessionState,
    useListOrganizations: () => ({ data: organizations, isPending: false }),
    apiKey: {
      list: () =>
        Promise.resolve({
          apiKeys: [
            {
              id: "key-a",
              name: "Production backend",
              configId: "live",
              start: "rr_live_ab",
              expiresAt: null,
              createdAt: new Date("2026-09-01T00:00:00.000Z"),
              lastRequest: null,
            },
          ],
        }),
    },
  };
});
vi.mock("./lib/auth-client", () => ({ authClient }));

import { defaultWidgetConfig, programTemplates } from "@refref/types";
import { consoleQuery } from "./lib/console";
import { queryClient } from "./lib/query-client";
import { App, createAppRouter } from "./router";

const at = "2026-09-28T10:11:12.345Z";
/** The `/apps/v1` path of the Acme Project of Workspace Alpha. */
const acmePath = "/apps/v1/workspaces/ws_a/projects/prj_acme";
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
const widgetConfig = {
  ...defaultWidgetConfig,
  title: "Stored title",
  subtitle: "Stored subtitle",
  shareMessage: "Join me",
};
const program = {
  ...record("program-a"),
  kind: "referral",
  name: "Spring referrals",
  status: "active",
  startDate: null,
  endDate: null,
  config: {
    schemaVersion: 1,
    brandConfig: {
      landingPageUrl: "https://acme.example.test/signup",
    },
    widgetConfig,
  },
};
const rule = {
  ...record("rule-a"),
  programId: "program-a",
  eventType: "purchase",
  beneficiaryRole: "referrer",
  purpose: "primary",
  name: "Launch reward",
  initialEffectiveAt: at,
};
const terms = {
  ...record("terms-a"),
  ruleId: "rule-a",
  programId: "program-a",
  beneficiaryRole: "referrer",
  benefitKind: "cash",
  version: 1,
  publishedAt: at,
  effectiveAt: at,
  enabled: true,
  calculation: "fixed",
  fixedAmountMinor: "2500",
  currency: "USD",
  currencyExponent: 2,
  rateBps: null,
  durationMode: "once",
  durationMonths: null,
  customUnitId: null,
  unit: null,
  quantity: null,
  validityDays: null,
  maxRewardsPerBeneficiary: null,
  roundingPolicy: "half_up",
  refundPolicy: "proportional",
  author: "user:user-a",
  changeNote: "First terms",
};
const published = {
  ruleId: "rule-a",
  termsVersionId: "terms-b",
  version: 2,
  publishedAt: at,
  effectiveAt: at,
};
// Grace refers; the Acme group is her referee, and Hedy acts for it.
const participant = (id: string, kind: string, externalId: string | null) => ({
  ...record(id),
  kind,
  externalId,
  name: null as string | null,
  email: null,
});
const referrer = {
  ...participant("participant-a", "individual", "ext-grace"),
  name: "Grace",
};
const referee = participant("participant-b", "group", "ext-acme");
const listed = (index: number) => ({
  ...participant(
    `participant-${index}`,
    "individual",
    `ext-participant-${index}`,
  ),
  isReferrer: false,
  isReferee: index % 2 === 1,
});
const enrollment = {
  ...record("enrollment-a"),
  participantId: "participant-a",
  programId: "program-a",
  startsAt: at,
  endsAt: null as string | null,
};
const enrollmentResult = {
  enrollmentId: "enrollment-a",
  participantId: "participant-a",
  programId: "program-a",
  startsAt: at,
  endsAt: at,
};
const code = {
  ...record("code-a"),
  code: "GRACE1",
  participantId: "participant-a",
  programId: "program-a",
};
const link = { ...record("link-a"), slug: "grace", refCodeId: "code-a" };
const referral = {
  ...record("referral-a"),
  referrerParticipantId: "participant-a",
  refereeParticipantId: "participant-b",
  enrollmentId: "enrollment-a",
  programId: "program-a",
  touchId: "touch-a",
  touchKind: "click",
  bindingEventId: "event-a",
  bindingSubscriptionFactId: null,
  bindingOccurredAt: at,
  selectedAt: at,
  policyVersionId: "policy-a",
  void: null,
};
const event = {
  ...record("event-a"),
  participantId: "participant-b",
  type: "purchase",
  actorParticipantId: "participant-c" as string | null,
  sourceEventId: "source-event-a",
  occurredAt: at,
  receivedAt: at,
  normalizedFacts: {},
  factsHash: "facts-a",
  processingState: "pending",
  processingReason: "reward_evaluation_pending",
  attemptCount: 1,
  nextAttemptAt: at,
};
const purchase = {
  ...record("purchase-a"),
  eventId: "event-a",
  eventType: "purchase",
  participantId: "participant-b",
  resourceType: "invoice",
  externalResourceId: "invoice-a",
  subscriptionId: null,
  paidAt: "2026-09-27T08:00:00.000Z",
  currency: "USD",
  currencyExponent: 2,
  paidAmountMinor: "10000",
  taxMinor: "0",
  commissionableAmountMinor: "10000",
};
const reward = {
  ...record("reward-a"),
  evaluationId: "evaluation-a",
  participantId: "participant-b",
  programId: "program-a",
  ruleId: "rule-a",
  termsVersionId: "terms-a",
  allowanceId: null,
  beneficiaryRole: "referrer",
  beneficiaryParticipantId: "participant-a",
  benefitKind: "cash",
  amountMinor: "2500",
  currency: "USD",
  currencyExponent: 2,
  typedBenefitSnapshot: null,
  purchaseId: "purchase-a",
  void: null as null | Record<string, string>,
  netAmountMinor: "2500",
  fulfillmentStatus: "pending",
  fulfillment: null,
  revocation: null,
  delivery: {
    method: "manual",
    status: "pending",
    reason: "awaiting_operator",
  },
};
const rewardVoid = {
  id: "void-a",
  reasonCode: "fraud",
  reason: "Test purchase",
  actor: "user:user-a",
  voidedAt: at,
};
const evaluation = {
  ...record("evaluation-a"),
  eventId: "event-a",
  conversionAttributionId: "attribution-a",
  participantId: "participant-b",
  programId: "program-a",
  ruleId: "rule-a",
  termsVersionId: "terms-a",
  beneficiaryRole: "referrer",
  allowanceId: null,
  outcome: "earned",
  reason: "earned",
  calculationSnapshot: {},
  evaluatedAt: at,
};
const adjustment = {
  ...record("adjustment-a"),
  purchaseAdjustmentId: "purchase-adjustment-a",
  rewardId: "reward-a",
  purchaseId: "purchase-a",
  currency: "USD",
  signedAmountMinor: "-500",
  calculationSnapshot: {},
};
/**
 * Core: a handler for each `METHOD /apps/v1/...` route of the test. It returns
 * the body of a 200 response, or a `Response`.
 */
type Handler = (body: unknown, url: URL) => unknown;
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
  // A handler can return a promise, to hold the response.
  return Promise.resolve(handler(body, url)).then((result) =>
    result instanceof Response ? result : json(200, result),
  );
});
/** The requests that core received for `METHOD /apps/v1/...`. */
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

// Dialogs and toasts render outside the app container.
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
/** The first form field with `name`, in `form` when it is given. */
function field(name: string, form?: HTMLFormElement | null) {
  const found = (form ?? document.body).querySelector<
    HTMLInputElement | HTMLSelectElement
  >(`[name="${name}"]`);
  if (!found) throw new Error(`No field ${name}`);
  return found;
}

/** Enters a value, as React sees it for a controlled field. */
function enter(
  element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string,
) {
  act(() => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(element),
      "value",
    )?.set?.call(element, value);
    element.dispatchEvent(
      new Event(element instanceof HTMLSelectElement ? "change" : "input", {
        bubbles: true,
      }),
    );
  });
}
const click = (element: HTMLElement) => act(() => element.click());
/** The switch of the Widget badge. */
function badgeSwitch() {
  const found = find<HTMLLabelElement>(
    "label",
    "Show \u201cPowered by RefRef\u201d on the Widget",
  ).querySelector<HTMLElement>('[role="switch"]');
  if (!found) throw new Error("No badge switch");
  return found;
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

beforeAll(() => {
  // jsdom has no media queries or resize observer; the sidebar, the theme,
  // and the scroll area of the Widget preview use them.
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
  // The router scrolls to the top after each navigation, and the search
  // list scrolls to its selected item.
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetch);
  queryClient.clear();
  member.role = "owner";
  enrollment.endsAt = null;
  reward.void = null;
  reward.netAmountMinor = "2500";
  core = {
    "GET /apps/v1/workspaces/ws_a/projects": () => [
      { ...project, sandbox: { id: "prj_acme_sandbox", slug: "acme-sandbox" } },
    ],
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme": () => ({
      ...project,
      counterpartId: "prj_acme_sandbox",
    }),
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/programs": () => [
      { ...program, enrollmentCount: 3, referralCount: 2 },
    ],
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a": () =>
      program,
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a/benefit-rules":
      () => [rule],
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules/rule-a/terms":
      () => [terms],
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/referrers": () => [
      referrer,
    ],
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/participants": () => [
      listed(1),
    ],
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/participants/participant-a":
      () => ({
        participant: referrer,
        enrollments: [enrollment],
        refCodes: [code],
        links: [link],
        referredBy: null,
        referrals: [referral],
        events: [],
      }),
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/participants/participant-b":
      () => ({
        participant: referee,
        enrollments: [],
        refCodes: [],
        links: [],
        referredBy: referral,
        referrals: [],
        events: [event],
      }),
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/referrals": () => [
      referral,
    ],
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/events": () => [event],
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/purchases": () => [
      purchase,
    ],
    // Grace referred the Acme group, which paid $100.00.
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/purchase-totals": (
      _body,
      url,
    ) => {
      const usd = {
        currency: "USD",
        currencyExponent: 2,
        amountMinor: "10000",
      };
      const totals = {
        "participant-a": {
          purchaseCount: 0,
          paid: [],
          referralCount: 1,
          paidReferralCount: 1,
          referredPurchaseCount: 1,
          referredPaid: [usd],
        },
        "participant-b": {
          purchaseCount: 1,
          paid: [usd],
          referralCount: 0,
          paidReferralCount: 0,
          referredPurchaseCount: 0,
          referredPaid: [],
        },
      };
      return (url.searchParams.get("participantIds") ?? "")
        .split(",")
        .flatMap((id) =>
          id in totals
            ? [{ participantId: id, ...totals[id as keyof typeof totals] }]
            : [],
        );
    },
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/rewards": () => [reward],
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/reward-evaluations": () => [
      evaluation,
    ],
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/reward-adjustments": () => [
      adjustment,
    ],
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a/summary":
      () => ({
        enrollments: 3,
        referrals: 2,
        earnedRewards: 1,
        customTotals: [],
      }),
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/custom-units": () => [],
    "GET /apps/v1/workspaces/ws_a/projects/prj_acme/search": () => ({
      participants: [
        {
          id: "participant-a",
          kind: "individual",
          externalId: "ext-grace",
          name: "Grace",
          email: null,
        },
      ],
      programs: [{ id: "program-a", name: "Spring referrals" }],
    }),
  };
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container?.remove();
  vi.unstubAllGlobals();
});

describe("Programs", () => {
  it("list the Programs of the Project, and an owner can create one", async () => {
    await open("/ws_a/prj_acme/programs");
    await waitFor(() => expect(text()).toContain("Spring referrals"));
    expect(text()).toContain("3 enrolled");
    expect(text()).toContain("2 referrals in all");
    expect(
      find('a[href="/ws_a/prj_acme/programs/program-a"]').textContent,
    ).toContain("Spring referrals");
    expect(text()).toContain("New program");
  });

  it("hide Program creation from a member", async () => {
    member.role = "member";
    await open("/ws_a/prj_acme/programs");
    await waitFor(() => expect(text()).toContain("Spring referrals"));
    expect(text()).not.toContain("New program");
  });

  it("tell that the Project has no Program", async () => {
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/programs"] = () => [];
    await open("/ws_a/prj_acme/programs");
    await waitFor(() => expect(text()).toContain("No programs yet"));
  });

  it("open the template gallery from New program, and a template's details", async () => {
    core["GET /apps/v1/workspaces/ws_a/program-templates"] = () =>
      programTemplates;
    const router = await open("/ws_a/prj_acme/programs");
    await waitFor(() => expect(text()).toContain("Spring referrals"));
    click(find("a", "New program"));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        "/ws_a/prj_acme/programs/new",
      ),
    );
    await waitFor(() => expect(text()).toContain("Give $20, get $20"));
    // Each card shows its rewards as chips and the apps known for it.
    expect(text()).toContain("New customer$20 account credit");
    // Each example app shows the first letter of its name on a tile.
    expect(text()).toContain("LikeAAirbnbUUber");
    expect(text()).toContain("Start from scratch");
    // The goal filter keeps the templates that drive it.
    click(button("Recurring revenue"));
    expect(text()).toContain("Reward the signup and the sale");
    expect(text()).not.toContain("Give $20, get $20");
    click(button("Repeat purchases"));
    expect(text()).toContain("Cashback on every purchase");
    expect(text()).not.toContain("Give $20, get $20");
    click(button("Any goal"));
    click(find<HTMLButtonElement>('button[aria-label^="Give $20, get $20:"]'));
    await waitFor(() => expect(text()).toContain("What people earn"));
    expect(text()).toContain(
      "When a referred customer signs up, the referred customer earns $20 in account credit, once per referred customer.",
    );
    click(button("Use this template"));
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        template: "give-get-credit",
        step: "basics",
      }),
    );
  });

  it("set up a template step by step, then create the Program with its Widget and rewards in one call and go live", async () => {
    core["GET /apps/v1/workspaces/ws_a/program-templates"] = () =>
      programTemplates;
    core["POST /apps/v1/workspaces/ws_a/projects/prj_acme/programs"] = () => ({
      ...program,
      id: "program-new",
      name: "Give $20, get $20",
      status: "draft",
    });
    core[
      "POST /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-new/publish"
    ] = () => ({
      ...program,
      id: "program-new",
      name: "Give $20, get $20",
      status: "active",
    });
    const router = await open(
      "/ws_a/prj_acme/programs/new?template=give-get-credit&step=basics",
    );
    await waitFor(() => expect(field("name").value).toBe("Give $20, get $20"));
    // An invalid landing page keeps the operator on the step; an empty one
    // shares codes instead.
    enter(field("landingPageUrl"), "acme signup");
    click(button("Continue"));
    expect(text()).toContain(
      "Enter the page where referred people land, starting with https://.",
    );
    expect(router.state.location.search.step).toBe("basics");
    enter(field("landingPageUrl"), "https://acme.example.test/signup");
    click(button("Continue"));
    await waitFor(() =>
      expect(text()).toContain("What do referrers and friends earn?"),
    );
    // The example plays the rewards out on one customer, in order.
    expect(text()).toContain(
      "When Ben signs up, Ben gets $20 in account credit.",
    );
    expect(text()).toContain(
      "When Ben pays $100, Ana gets $20 in account credit.",
    );
    click(button("Continue"));
    await waitFor(() => expect(text()).toContain("Make the Widget yours"));
    click(button("Continue"));
    await waitFor(() =>
      expect(text()).toContain(
        "Nothing is saved until you save a draft or go live.",
      ),
    );
    expect(text()).toContain("Rewards (2)");
    // Nothing is saved before Save as draft or Go live.
    expect(
      requests("POST /apps/v1/workspaces/ws_a/projects/prj_acme/programs"),
    ).toEqual([]);
    click(button("Go live"));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        "/ws_a/prj_acme/programs/program-new",
      ),
    );
    expect(router.state.location.search).toEqual({ tab: "tracking" });
    await waitFor(() =>
      expect(text()).toContain(
        "Give $20, get $20 is live. Install the Widget next.",
      ),
    );
    // Go live creates the draft, then publishes it.
    expect(
      requests(
        "POST /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-new/publish",
      ),
    ).toHaveLength(1);
    const created = requests(
      "POST /apps/v1/workspaces/ws_a/projects/prj_acme/programs",
    );
    expect(created).toHaveLength(1);
    expect(created[0]?.body).toMatchObject({
      name: "Give $20, get $20",
      kind: "referral",
      landingPageUrl: "https://acme.example.test/signup",
      widgetConfig: {
        title: "Give $20, get $20",
        launcher: { text: "Give $20" },
      },
    });
    expect((created[0]?.body as { rules: unknown[] }).rules).toEqual([
      {
        name: "Referrer credit",
        purpose: "primary",
        eventType: "purchase",
        beneficiaryRole: "referrer",
        terms: expect.objectContaining({
          benefitKind: "credit",
          calculation: "fixed",
          fixedAmountMinor: "2000",
          currency: "USD",
        }) as unknown,
      },
      expect.objectContaining({
        name: "Welcome credit",
        eventType: "signup",
        beneficiaryRole: "referee",
      }),
    ]);
    // Nothing is saved after the Program: its Widget and rules came with it.
    expect(
      requests("POST /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules"),
    ).toEqual([]);
    expect(
      requests(
        "PUT /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-new/config",
      ),
    ).toEqual([]);
  });

  it("create no Program when a reward is refused, keep the setup, and create it on retry", async () => {
    core["GET /apps/v1/workspaces/ws_a/program-templates"] = () =>
      programTemplates;
    // Core creates the Program with its rules in one transaction, so a
    // refused rule refuses the whole Program.
    let refuse = true;
    core["POST /apps/v1/workspaces/ws_a/projects/prj_acme/programs"] = (
      body,
    ) =>
      refuse && (body as { rules?: unknown[] }).rules?.length
        ? json(400, {
            error: {
              code: "VALIDATION_ERROR",
              message: "Rule refused.",
              details: [
                {
                  path: "rules.0.terms.fixedAmountMinor",
                  message: "Too high.",
                },
              ],
            },
          })
        : { ...program, id: "program-new" };
    core["POST /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules"] =
      () => json(409, { error: { code: "CONFLICT", message: "Rule exists." } });
    const router = await open(
      "/ws_a/prj_acme/programs/new?template=cash-per-customer&step=basics",
    );
    await waitFor(() => expect(field("landingPageUrl").value).toBe(""));
    enter(field("landingPageUrl"), "https://acme.example.test");
    for (const heading of [
      "What do referrers and friends earn?",
      "Make the Widget yours",
      "Check and create",
    ]) {
      click(button("Continue"));
      await waitFor(() => expect(find("h2").textContent).toBe(heading));
    }
    click(button("Save as draft"));
    // The error names the refused reward.
    await waitFor(() =>
      expect(text()).toContain('Rule refused. "Referral bounty": Too high.'),
    );
    expect(router.state.location.pathname).toBe("/ws_a/prj_acme/programs/new");
    expect(router.state.location.search.step).toBe("review");
    expect(
      requests("POST /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules"),
    ).toEqual([]);
    expect(button("Save as draft").disabled).toBe(false);
    // Everything the operator entered is kept: a retry sends the same
    // Program, and nothing is typed again.
    refuse = false;
    click(button("Save as draft"));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        "/ws_a/prj_acme/programs/program-new",
      ),
    );
    const [refused, created] = requests(
      "POST /apps/v1/workspaces/ws_a/projects/prj_acme/programs",
    );
    expect(created?.body).toEqual(refused?.body);
    expect(created?.body).toMatchObject({
      landingPageUrl: "https://acme.example.test",
    });
  });

  it("refuse a 21st reward in the setup, as program.create takes at most 20", async () => {
    core["GET /apps/v1/workspaces/ws_a/program-templates"] = () =>
      programTemplates;
    await open(
      "/ws_a/prj_acme/programs/new?template=cash-per-customer&step=rewards",
    );
    await waitFor(() => expect(text()).toContain("Add a reward"));
    for (let added = 0; added < 20; added += 1) click(button("Add a reward"));
    click(button("Continue"));
    expect(text()).toContain("A Program starts with at most 20 rewards.");
    expect(
      requests("POST /apps/v1/workspaces/ws_a/projects/prj_acme/programs"),
    ).toEqual([]);
  });

  it("rate each reward and show what a referred customer costs, against the order value", async () => {
    core["GET /apps/v1/workspaces/ws_a/program-templates"] = () =>
      programTemplates;
    await open(
      "/ws_a/prj_acme/programs/new?template=give-get-credit&step=rewards",
    );
    await waitFor(() =>
      expect(text()).toContain(
        "Each referred customer costs about $40 in rewards, 40% of a $100 first order.",
      ),
    );
    expect(text()).toContain("Good · 20%");
    enter(field("orderValue"), "500");
    expect(text()).toContain(
      "Each referred customer costs about $40 in rewards, 8% of a $500 first order.",
    );
    expect(text()).toContain("Low · 4%");
    expect(text()).toContain(
      "When Ben pays $500, Ana gets $20 in account credit.",
    );
  });

  it("keep the landing page and currency when the operator picks another template", async () => {
    core["GET /apps/v1/workspaces/ws_a/program-templates"] = () =>
      programTemplates;
    const router = await open(
      "/ws_a/prj_acme/programs/new?template=give-get-credit&step=basics",
    );
    await waitFor(() => expect(field("name").value).toBe("Give $20, get $20"));
    enter(field("landingPageUrl"), "https://acme.example.test/join");
    click(button("Choose another template"));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    await waitFor(() => expect(text()).toContain("A free month for both"));
    click(
      find<HTMLButtonElement>('button[aria-label^="A free month for both:"]'),
    );
    await waitFor(() => expect(text()).toContain("Use this template"));
    click(button("Use this template"));
    await waitFor(() =>
      expect(field("landingPageUrl").value).toBe(
        "https://acme.example.test/join",
      ),
    );
    // The name was the old template's, so the new template names it.
    expect(field("name").value).toBe("A free month for both");
  });

  it("set up a loyalty Program from scratch without a Widget step", async () => {
    core["GET /apps/v1/workspaces/ws_a/program-templates"] = () =>
      programTemplates;
    await open("/ws_a/prj_acme/programs/new?template=scratch-loyalty");
    await waitFor(() => expect(text()).toContain("Name your Program"));
    const steps = find("nav[aria-label='Setup steps']").textContent;
    expect(steps).toContain("Rewards");
    expect(steps).toContain("Review");
    expect(steps).not.toContain("Widget");
    expect(field("name").value).toBe("");
  });

  it("say that Program counts start at the oldest loaded referral when a full page reaches into the period", async () => {
    // A full page of 50 referrals, all from the last few days: older ones
    // were not loaded, so the card does not claim 30 days.
    const now = Date.now();
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/referrals"] = () =>
      Array.from({ length: 50 }, (_, index) => ({
        ...referral,
        id: `referral-${index}`,
        bindingOccurredAt: new Date(now - (index + 1) * 3600_000).toISOString(),
      }));
    await open("/ws_a/prj_acme/programs");
    await waitFor(() => expect(text()).toMatch(/Referred signups, since /));
    expect(text()).not.toContain("Referred signups, last 30 days");
  });

  it("let a member fill the setup but not create the Program", async () => {
    member.role = "member";
    core["GET /apps/v1/workspaces/ws_a/program-templates"] = () =>
      programTemplates;
    await open(
      "/ws_a/prj_acme/programs/new?template=give-get-credit&step=review",
    );
    await waitFor(() =>
      expect(text()).toContain("Only a Workspace owner or admin can create it"),
    );
    expect(text()).toContain(
      "Only a Workspace owner or admin can create a Program.",
    );
    expect(button("Go live").disabled).toBe(true);
    expect(button("Save as draft").disabled).toBe(true);
  });

  it("say when the templates could not load, retry, and still offer a blank Program", async () => {
    // No templates route: core answers 404.
    await open("/ws_a/prj_acme/programs/new");
    await waitFor(() =>
      expect(text()).toContain(
        "Templates could not load. You can still start from scratch.",
      ),
    );
    expect(text()).not.toContain("No template matches");
    expect(text()).toContain("Start from scratch");
    core["GET /apps/v1/workspaces/ws_a/program-templates"] = () =>
      programTemplates;
    click(button("Try again"));
    await waitFor(() => expect(text()).toContain("Give $20, get $20"));
    expect(text()).not.toContain("Templates could not load");
  });

  it("check the Program settings before saving, and say when only the name was saved", async () => {
    core[
      "PUT /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a/name"
    ] = () => program;
    core[
      "PUT /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a/config"
    ] = () =>
      json(409, { error: { code: "CONFLICT", message: "Config changed." } });
    await open("/ws_a/prj_acme/programs/program-a?tab=settings");
    await waitFor(() => expect(field("name").value).toBe("Spring referrals"));
    // The save bar submits through the form, so an invalid URL stops it.
    enter(field("landingPageUrl"), "not a url");
    await waitFor(() => expect(button("Save changes")).toBeTruthy());
    click(button("Save changes"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    // Nothing was sent, so nothing failed either.
    expect(document.querySelector("[data-sonner-toast]")).toBeNull();
    enter(field("name"), "Autumn referrals");
    enter(field("landingPageUrl"), "https://acme.example.test/invite");
    click(button("Save changes"));
    await waitFor(() =>
      expect(text()).toContain(
        "The name was saved, but the landing page was not: Config changed.",
      ),
    );
    expect(
      requests(
        "PUT /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a/name",
      ),
    ).toHaveLength(1);
    // The unsaved landing page stays for another try.
    expect(field("landingPageUrl").value).toBe(
      "https://acme.example.test/invite",
    );
  });

  it("show the not-found view for a Project of another Workspace", async () => {
    await open("/ws_a/beta/programs");
    await waitFor(() =>
      expect(text()).toContain("This page could not be found."),
    );
  });
});

describe("Program setup", () => {
  it("opens on the Overview with the counts of the Program", async () => {
    await open("/ws_a/prj_acme/programs/program-a");
    await waitFor(() => expect(text()).toContain("Customers enrolled"));
    // The counts of `analytics.summary`: enrollments and earned rewards.
    await waitFor(() => expect(text()).toContain("Can share a link3"));
    expect(text()).toContain("1 in all");
    expect(
      find('nav[aria-label="Program sections"] a[aria-current="page"]')
        .textContent,
    ).toBe("Overview");
    await waitFor(() =>
      expect(text()).toContain(
        "When a referred customer makes a purchase, the referrer earns $25.00 in cash, once per referred customer.",
      ),
    );
  });

  it("goes live only when the checks pass, then pauses, resumes, and ends the Program", async () => {
    const base =
      "/apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a";
    let current = { ...program, status: "draft", startDate: null };
    let problems = [
      { code: "no_referrer_rule", message: "Add a reward for referrers." },
    ];
    core[`GET ${base}`] = () => current;
    core[`GET ${base}/readiness`] = () => ({
      programId: "program-a",
      status: current.status,
      ready: problems.length === 0,
      problems,
    });
    for (const [action, status] of [
      ["publish", "active"],
      ["pause", "paused"],
      ["resume", "active"],
      ["end", "ended"],
    ] as const)
      core[`POST ${base}/${action}`] = () => {
        current = { ...current, status };
        return current;
      };
    const dialogButton = (label: string) =>
      find<HTMLButtonElement>('[role="alertdialog"] button', label);
    await open("/ws_a/prj_acme/programs/program-a");
    await waitFor(() => expect(text()).toContain("This Program is a draft"));
    // A failed check blocks Go live and says what to fix.
    click(button("Go live"));
    await waitFor(() =>
      expect(text()).toContain("Add a reward for referrers."),
    );
    expect(dialogButton("Go live").disabled).toBe(true);
    click(dialogButton("Close"));
    problems = [];
    await queryClient.invalidateQueries();
    click(button("Go live"));
    await waitFor(() =>
      expect(text()).toContain("Rewards, landing page, and delivery are set."),
    );
    await waitFor(() => expect(dialogButton("Go live").disabled).toBe(false));
    click(dialogButton("Go live"));
    await waitFor(() => expect(button("Pause")).toBeTruthy());
    expect(requests(`POST ${base}/publish`)).toHaveLength(1);
    // Pause asks first; Resume does not.
    click(button("Pause"));
    click(dialogButton("Pause program"));
    await waitFor(() => expect(text()).toContain("This Program is paused"));
    click(button("Resume"));
    await waitFor(() => expect(button("Pause")).toBeTruthy());
    expect(requests(`POST ${base}/resume`)).toHaveLength(1);
    // End is in the settings, behind the Program's name.
    click(find('nav[aria-label="Program sections"] a', "Settings"));
    await waitFor(() => expect(button("End program")).toBeTruthy());
    click(button("End program"));
    await waitFor(() =>
      expect(dialogButton("End program").disabled).toBe(true),
    );
    enter(find<HTMLInputElement>("#end-program-name"), "Spring referrals");
    await waitFor(() =>
      expect(dialogButton("End program").disabled).toBe(false),
    );
    click(dialogButton("End program"));
    await waitFor(() => expect(text()).toContain("This Program ended"));
    expect(requests(`POST ${base}/end`)).toHaveLength(1);
  });

  it("renames the Program for an owner", async () => {
    core[
      "PUT /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a/name"
    ] = () => program;
    await open("/ws_a/prj_acme/programs/program-a?tab=settings");
    await waitFor(() => expect(field("name").value).toBe("Spring referrals"));
    enter(field("name"), "Autumn referrals");
    await waitFor(() => expect(button("Save changes")).toBeTruthy());
    click(button("Save changes"));
    await waitFor(() =>
      expect(
        requests(
          "PUT /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a/name",
        ),
      ).toEqual([{ query: {}, body: { name: "Autumn referrals" } }]),
    );
    // The landing page did not change, so the config is not saved.
    expect(
      requests(
        "PUT /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a/config",
      ),
    ).toEqual([]);
  });

  it("saves a new landing page in the Program config", async () => {
    core[
      "PUT /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a/config"
    ] = () => program;
    await open("/ws_a/prj_acme/programs/program-a?tab=settings");
    await waitFor(() =>
      expect(field("landingPageUrl").value).toBe(
        "https://acme.example.test/signup",
      ),
    );
    enter(field("landingPageUrl"), "https://acme.example.test/invite");
    await waitFor(() => expect(button("Save changes")).toBeTruthy());
    click(button("Save changes"));
    await waitFor(() =>
      expect(
        requests(
          "PUT /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a/config",
        ),
      ).toEqual([
        {
          query: {},
          body: {
            config: {
              ...program.config,
              brandConfig: {
                landingPageUrl: "https://acme.example.test/invite",
              },
            },
          },
        },
      ]),
    );
  });

  it("creates a reward rule with its first reward terms", async () => {
    core["POST /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules"] =
      () => published;
    await open("/ws_a/prj_acme/programs/program-a?tab=rules");
    await waitFor(() =>
      expect(
        find<HTMLInputElement>('input[aria-label="Rule name"]').value,
      ).toBe("Launch reward"),
    );
    click(button("Add reward rule"));
    const form = field("changeNote").closest("form");
    enter(field("name", form), "Bonus");
    enter(field("purpose", form), "bonus");
    enter(field("changeNote", form), "Launch");
    submit(button("Create reward rule"));
    await waitFor(() =>
      expect(
        requests(
          "POST /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules",
        ),
      ).toEqual([
        {
          query: {},
          body: {
            programId: "program-a",
            name: "Bonus",
            purpose: "bonus",
            eventType: "purchase",
            beneficiaryRole: "referrer",
            terms: {
              benefitKind: "cash",
              calculation: "fixed",
              durationMode: "once",
              enabled: true,
              changeNote: "Launch",
              fixedAmountMinor: "1000",
              currency: "USD",
              currencyExponent: 2,
              roundingPolicy: "half_up",
              refundPolicy: "proportional",
            },
          },
        },
      ]),
    );
    await waitFor(() => expect(text()).toContain("Reward saved."));
  });

  it("creates a reward rule for the referred customer, who takes no cash", async () => {
    core["POST /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules"] =
      () => published;
    await open("/ws_a/prj_acme/programs/program-a?tab=rules");
    await waitFor(() =>
      expect(
        find<HTMLInputElement>('input[aria-label="Rule name"]').value,
      ).toBe("Launch reward"),
    );
    click(button("Add reward rule"));
    const form = field("changeNote").closest("form");
    enter(field("name", form), "Welcome credit");
    enter(field("role", form), "referee");
    // Cash is not offered to the referred customer.
    expect(field("kind", form).value).toBe("credit");
    expect(
      find("option", "cash (referrer only)").hasAttribute("disabled"),
    ).toBe(true);
    enter(field("changeNote", form), "Launch");
    submit(button("Create reward rule"));
    await waitFor(() =>
      expect(
        requests(
          "POST /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules",
        )[0]?.body,
      ).toMatchObject({
        name: "Welcome credit",
        beneficiaryRole: "referee",
        terms: { benefitKind: "credit" },
      }),
    );
  });

  it("creates a referrer rule on a custom event, and links to the referral events", async () => {
    core["POST /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules"] =
      () => published;
    await open("/ws_a/prj_acme/programs/program-a?tab=rules");
    await waitFor(() =>
      expect(
        find<HTMLInputElement>('input[aria-label="Rule name"]').value,
      ).toBe("Launch reward"),
    );
    click(button("Add reward rule"));
    const form = field("changeNote").closest("form");
    enter(field("name", form), "Demo bonus");
    enter(field("eventChoice", form), "custom");
    enter(field("event", form), "custom_demo_booked");
    expect(form?.textContent).toContain(
      "A custom event pays when the referred customer sends it after their referral starts.",
    );
    expect(find("a", "Manage referral events").getAttribute("href")).toBe(
      "/ws_a/prj_acme/settings/general",
    );
    enter(field("changeNote", form), "Launch");
    submit(button("Create reward rule"));
    await waitFor(() =>
      expect(
        requests(
          "POST /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules",
        )[0]?.body,
      ).toMatchObject({
        name: "Demo bonus",
        eventType: "custom_demo_booked",
        beneficiaryRole: "referrer",
        terms: { durationMode: "once" },
      }),
    );
  });

  it("publishes new terms of a rule from its latest terms", async () => {
    core[
      "POST /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules/rule-a/terms"
    ] = () => published;
    await open("/ws_a/prj_acme/programs/program-a?tab=rules");
    await waitFor(() => expect(field("amount").value).toBe("25.00"));
    expect(() => button("Publish changes")).toThrow();
    enter(field("amount"), "30.00");
    enter(field("changeNote"), "Raise");
    submit(button("Publish changes"));
    await waitFor(() =>
      expect(
        requests(
          "POST /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules/rule-a/terms",
        ),
      ).toEqual([
        {
          query: {},
          body: {
            terms: expect.objectContaining({
              calculation: "fixed",
              fixedAmountMinor: "3000",
              changeNote: "Raise",
            }) as unknown,
          },
        },
      ]),
    );
  });

  it("renames a reward rule", async () => {
    core[
      "PUT /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules/rule-a/name"
    ] = () => ({
      ruleId: "rule-a",
      name: "Spring reward",
    });
    await open("/ws_a/prj_acme/programs/program-a?tab=rules");
    await waitFor(() =>
      expect(
        find<HTMLInputElement>('input[aria-label="Rule name"]').value,
      ).toBe("Launch reward"),
    );
    const ruleName = find<HTMLInputElement>('input[aria-label="Rule name"]');
    expect(ruleName.value).toBe("Launch reward");
    enter(ruleName, "Spring reward");
    submit(ruleName);
    await waitFor(() =>
      expect(
        requests(
          "PUT /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules/rule-a/name",
        ),
      ).toEqual([{ query: {}, body: { name: "Spring reward" } }]),
    );
    await waitFor(() => expect(text()).toContain("Rule renamed."));
    // The rules load again after the change.
    expect(
      requests(
        "GET /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a/benefit-rules",
      ),
    ).toHaveLength(2);
  });

  it("publishes a percentage for a fixed number of months", async () => {
    core[
      "POST /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules/rule-a/terms"
    ] = () => published;
    await open("/ws_a/prj_acme/programs/program-a?tab=rules");
    await waitFor(() => expect(field("amount").value).toBe("25.00"));
    enter(field("unit"), "percent");
    enter(field("rate"), "15");
    enter(field("duration"), "fixed");
    enter(field("months"), "12");
    enter(field("changeNote"), "Share revenue");
    submit(button("Publish changes"));
    await waitFor(() =>
      expect(
        requests(
          "POST /apps/v1/workspaces/ws_a/projects/prj_acme/benefit-rules/rule-a/terms",
        ),
      ).toEqual([
        {
          query: {},
          body: {
            terms: {
              benefitKind: "cash",
              calculation: "percentage",
              rateBps: 1500,
              durationMode: "fixed",
              durationMonths: 12,
              enabled: true,
              changeNote: "Share revenue",
              roundingPolicy: "half_up",
              refundPolicy: "proportional",
            },
          },
        },
      ]),
    );
  });

  it("keeps the unpublished edits of one Program off another", async () => {
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-b"] =
      () => ({
        ...program,
        id: "program-b",
        name: "Autumn referrals",
      });
    core[
      "GET /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-b/benefit-rules"
    ] = () => [];
    const router = await open("/ws_a/prj_acme/programs/program-b?tab=rules");
    await waitFor(() => expect(text()).toContain("No reward rules yet"));
    const openProgram = (id: string) =>
      act(() =>
        router.navigate({
          to: "/$workspaceId/$projectId/programs/$id",
          params: { workspaceId: "ws_a", projectId: "prj_acme", id },
          search: { tab: "rules" },
        }),
      );
    await openProgram("program-a");
    await waitFor(() => expect(field("amount").value).toBe("25.00"));
    enter(field("amount"), "40.00");
    await waitFor(() => expect(button("Publish changes")).toBeTruthy());
    // Program B is in the cache, so its page shows at once.
    await openProgram("program-b");
    await waitFor(() => expect(text()).toContain("Autumn referrals"));
    expect(text()).toContain("No reward rules yet");
    expect(() => button("Publish changes")).toThrow();
  });

  it("show the reward rules read-only to a member", async () => {
    member.role = "member";
    await open("/ws_a/prj_acme/programs/program-a?tab=rules");
    await waitFor(() =>
      expect(text()).toContain(
        "Only a Workspace owner or admin can change reward rules.",
      ),
    );
    await waitFor(() => expect(field("amount").disabled).toBe(true));
    expect(text()).not.toContain("Add reward rule");
    expect(text()).not.toContain("Rename");
  });

  it("show the installation with the Project and Program IDs", async () => {
    await open("/ws_a/prj_acme/programs/program-a?tab=tracking");
    await waitFor(() => expect(text()).toContain("Is it connected?"));
    expect(text()).toContain("prj_acme");
    // The Widget install steps are in the Widget tab.
    expect(text()).not.toContain("widget.v1.js");
    // The landing script captures the click; the signup identifies the
    // browser with its handle cookie, and the Widget waits for no capture.
    expect(text()).toContain(
      '<script src="http://localhost:3005/attribution.v1.js" data-api-url="https://api.example.test"></script>',
    );
    // Each snippet calls the API origin of the build.
    expect(text()).toContain(
      "fetch('https://api.example.test/v1/track/events'",
    );
    expect(text()).not.toContain("localhost:3001");
    expect(text()).toContain("...(handle && { identify: { handle } })");
    expect(text()).not.toContain("RefRefAttribution");
  });

  it("show the stored Widget design and save a change", async () => {
    core[
      "PUT /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a/config"
    ] = () => program;
    await open("/ws_a/prj_acme/programs/program-a?tab=widget");
    await waitFor(() =>
      expect(find<HTMLInputElement>("#title").value).toBe("Stored title"),
    );
    // The install steps of the Widget follow its design. The page snippet
    // names no Program; the token does.
    expect(text()).toContain("token: await widgetToken(),");
    expect(text()).toContain("apiUrl: 'https://api.example.test'");
    expect(text()).toContain(
      '<script src="http://localhost:3005/widget.v1.js"></script>',
    );
    click(button("Show the token code"));
    await waitFor(() => expect(text()).toContain("programId: 'program-a'"));
    expect(text()).not.toContain("You have unsaved design changes");
    // Discard returns to the stored design.
    enter(find<HTMLInputElement>("#title"), "Draft title");
    await waitFor(() =>
      expect(text()).toContain("You have unsaved design changes"),
    );
    click(button("Discard"));
    expect(find<HTMLInputElement>("#title").value).toBe("Stored title");
    // The save bar leaves after its exit animation.
    await waitFor(() =>
      expect(text()).not.toContain("You have unsaved design changes"),
    );
    enter(find<HTMLInputElement>("#title"), "New title");
    await waitFor(() =>
      expect(text()).toContain("You have unsaved design changes"),
    );
    click(button("Save design changes"));
    await waitFor(() =>
      expect(
        requests(
          "PUT /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a/config",
        ),
      ).toEqual([
        {
          query: {},
          body: {
            config: {
              ...program.config,
              widgetConfig: {
                ...widgetConfig,
                title: "New title",
              },
            },
          },
        },
      ]),
    );
    await waitFor(() => expect(text()).toContain("Widget design saved"));
    // The saved config loads again, so that a later save starts from it.
    await waitFor(() =>
      expect(
        requests(
          "GET /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a",
        ),
      ).toHaveLength(2),
    );
  });

  it("import a theme from pasted CSS, turn off the badge, and save both", async () => {
    core[
      "PUT /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a/config"
    ] = () => program;
    await open("/ws_a/prj_acme/programs/program-a?tab=widget");
    await waitFor(() =>
      expect(find<HTMLInputElement>("#title").value).toBe("Stored title"),
    );
    click(button("Import"));
    enter(
      find<HTMLTextAreaElement>("#themeCss"),
      ":root { --primary: #c2410c; --radius: 0.5rem; --chart-1: #000; } .dark { --primary: oklch(0.7 0.16 45); }",
    );
    click(button("Import theme"));
    await waitFor(() =>
      expect(text()).toContain(
        "Took 2 colors and the radius. Not used by the Widget: --chart-1.",
      ),
    );
    const badge = badgeSwitch();
    expect(badge.hasAttribute("data-disabled")).toBe(false);
    click(badge);
    click(button("Save design changes"));
    await waitFor(() =>
      expect(
        requests(
          "PUT /apps/v1/workspaces/ws_a/projects/prj_acme/programs/program-a/config",
        ),
      ).toEqual([
        {
          query: {},
          body: {
            config: {
              ...program.config,
              widgetConfig: {
                ...widgetConfig,
                showBadge: false,
                theme: {
                  ...widgetConfig.theme,
                  radius: 8,
                  overrides: {
                    light: { primary: "#c2410c" },
                    dark: { primary: "oklch(0.7 0.16 45)" },
                  },
                },
              },
            },
          },
        },
      ]),
    );
  });
});

describe("Participants", () => {
  // The Participants page replaces the Customers and Product users pages.
  it.each(["/ws_a/prj_acme/customers", "/ws_a/prj_acme/product-users"])(
    "leave no page at the retired path %s",
    async (path) => {
      await open(path);
      await waitFor(() =>
        expect(text()).toContain("This page could not be found."),
      );
    },
  );

  it("have the Customers sidebar entry", async () => {
    await open("/ws_a/prj_acme/participants");
    await waitFor(() =>
      expect(find("a", "Customers").getAttribute("href")).toBe(
        "/ws_a/prj_acme/participants",
      ),
    );
    const links = [...document.body.querySelectorAll("a")].map((element) =>
      element.textContent.trim(),
    );
    expect(links).not.toContain("Participants");
    expect(links).not.toContain("Product users");
  });

  it("list every loaded customer with a link to the profile", async () => {
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/participants"] = (
      _body,
      url,
    ) =>
      url.searchParams.get("offset") === "0"
        ? Array.from({ length: 50 }, (_item, index) => listed(index))
        : [listed(50)];
    await open("/ws_a/prj_acme/participants");
    // A full first page loads the next one; the short second page ends it.
    await waitFor(() => expect(text()).toContain("ext-participant-50"));
    expect(text()).toContain("ext-participant-49");
    expect(text()).toContain("51 customers");
    expect(
      document.body.querySelector(
        'a[href="/ws_a/prj_acme/participants/participant-1"]',
      )?.textContent,
    ).toContain("ext-participant-1");
    expect(
      requests(
        "GET /apps/v1/workspaces/ws_a/projects/prj_acme/participants",
      ).map(({ query }) => query),
    ).toEqual([{ offset: "0" }, { offset: "50" }]);
  });

  it("show the referrals, revenue, and rewards of each customer", async () => {
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/participants"] =
      () => [
        { ...referrer, isReferrer: true, isReferee: false },
        { ...referee, isReferrer: false, isReferee: true },
      ];
    await open("/ws_a/prj_acme/participants");
    await waitFor(() => expect(text()).toContain("Who matters most?"));
    await waitFor(() => expect(text()).toContain("$100.00"));
    // Grace referred the Acme group, which paid; Grace earned the reward.
    expect(text()).toContain("1 paid");
    expect(text()).toContain("$25.00");
    // With one Program, the rows do not repeat its name.
    expect(text()).not.toContain("Spring referrals");
    expect(find("a", "Grace").getAttribute("href")).toBe(
      "/ws_a/prj_acme/participants/participant-a",
    );
  });

  it("narrow the customers to a segment and a search from the URL", async () => {
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/participants"] =
      () => [
        { ...referrer, isReferrer: true, isReferee: false },
        { ...referee, isReferrer: false, isReferee: true },
      ];
    await open("/ws_a/prj_acme/participants?segment=referred");
    await waitFor(() =>
      expect(text()).toContain("Who joined through a referral?"),
    );
    await waitFor(() => expect(text()).toContain("ext-acme"));
    expect(
      document.body.querySelector(
        'a[href="/ws_a/prj_acme/participants/participant-b"]',
      ),
    ).not.toBeNull();
    // Only the referred customer: Grace referred, and was not referred.
    expect(document.body.querySelectorAll("tbody tr")).toHaveLength(1);
    act(() => root?.unmount());
    await open("/ws_a/prj_acme/participants?q=grace");
    await waitFor(() =>
      expect(
        document.body.querySelector(
          'a[href="/ws_a/prj_acme/participants/participant-a"]',
        ),
      ).not.toBeNull(),
    );
    expect(text()).not.toContain("ext-acme");
    expect(document.body.querySelectorAll("tbody tr")).toHaveLength(1);
    // The segments filter the loaded rows; core gets no filter.
    expect(
      requests(
        "GET /apps/v1/workspaces/ws_a/projects/prj_acme/participants",
      ).every(({ query }) => !("kind" in query)),
    ).toBe(true);
  });

  it("enroll a customer by kind and external ID, then open the profile", async () => {
    core["POST /apps/v1/workspaces/ws_a/projects/prj_acme/enrollments"] =
      () => ({
        ...enrollmentResult,
        endsAt: null,
      });
    await open("/ws_a/prj_acme/participants");
    await waitFor(() => expect(text()).toContain("ext-participant-1"));
    click(button("Enroll a customer"));
    await waitFor(() => expect(text()).toContain("Name the customer"));
    enter(field("externalId"), "ext-agency");
    submit(button("Enroll customer"));
    await waitFor(() =>
      expect(
        requests("POST /apps/v1/workspaces/ws_a/projects/prj_acme/enrollments"),
      ).toEqual([
        {
          query: {},
          body: {
            participant: { kind: "individual", externalId: "ext-agency" },
            programId: "program-a",
          },
        },
      ]),
    );
    await waitFor(() =>
      expect(text()).toContain("Which Programs is Grace in?"),
    );
  });

  it("do not offer enrollment to a member", async () => {
    member.role = "member";
    await open("/ws_a/prj_acme/participants");
    await waitFor(() => expect(text()).toContain("ext-participant-1"));
    expect(text()).not.toContain("Enroll a customer");
  });

  it("open the first page of the customers of another Project", async () => {
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/participants"] = () =>
      Array.from({ length: 10 }, (_item, index) => listed(index));
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme_sandbox"] = () => ({
      ...project,
      id: "prj_acme_sandbox",
      environment: "sandbox",
      liveProjectId: "prj_acme",
      slug: "acme-sandbox",
      counterpartId: "prj_acme",
    });
    core[
      "GET /apps/v1/workspaces/ws_a/projects/prj_acme_sandbox/participants"
    ] = () => [listed(70)];
    const router = await open("/ws_a/prj_acme/participants");
    await waitFor(() => expect(text()).toContain("ext-participant-9"));
    await act(() =>
      router.navigate({
        to: "/$workspaceId/$projectId/participants",
        params: { workspaceId: "ws_a", projectId: "prj_acme_sandbox" },
      }),
    );
    await waitFor(() => expect(text()).toContain("ext-participant-70"));
    expect(text()).not.toContain("ext-participant-9");
    expect(
      requests(
        "GET /apps/v1/workspaces/ws_a/projects/prj_acme_sandbox/participants",
      ).map(({ query }) => query.offset),
    ).toEqual(["0"]);
  });
});

describe("Customer profile", () => {
  it("shows a referrer's memberships, codes, and referrals", async () => {
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/participants"] =
      () => [
        { ...referrer, isReferrer: true, isReferee: false },
        { ...referee, isReferrer: false, isReferee: true },
      ];
    await open("/ws_a/prj_acme/participants/participant-a");
    await waitFor(() =>
      expect(text()).toContain("Which Programs is Grace in?"),
    );
    expect(text()).toContain("ext-grace");
    await waitFor(() => expect(text()).toContain("Spring referrals"));
    expect(text()).toContain("Active");
    expect(text()).toContain("GRACE1");
    expect(find("a", "http://localhost:3002/GRACE1")).toBeTruthy();
    expect(find("a", "http://localhost:3002/acme/grace")).toBeTruthy();
    // An owner can enroll and end an enrollment.
    expect(button("Enroll in a Program")).toBeTruthy();
    expect(button("End")).toBeTruthy();
    click(find("[role=tab]", "Referrals1"));
    await waitFor(() => expect(text()).toContain("Who did Grace refer?"));
    expect(
      document.body.querySelector(
        'a[href="/ws_a/prj_acme/participants/participant-b"]',
      ),
    ).not.toBeNull();
    expect(text()).toContain("Purchased");
  });

  it("shows who referred a customer, and their events in the activity", async () => {
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/participants"] =
      () => [{ ...referrer, isReferrer: true, isReferee: false }];
    await open("/ws_a/prj_acme/participants/participant-b?tab=activity");
    await waitFor(() => expect(text()).toContain("What has ext-acme done?"));
    expect(text()).toContain("Referred by Grace");
    expect(
      document.body.querySelector(
        'a[href="/ws_a/prj_acme/participants/participant-a"]',
      ),
    ).not.toBeNull();
    expect(text()).toContain("Purchased $100.00");
    expect(text()).toContain("Pending");
    // With one Program, the sentence leaves out its name.
    expect(text()).toContain("Referred by Grace");
    expect(text()).not.toContain("in Spring referrals");
  });

  it("shows no change controls to a member", async () => {
    member.role = "member";
    await open("/ws_a/prj_acme/participants/participant-a");
    await waitFor(() =>
      expect(text()).toContain("Which Programs is Grace in?"),
    );
    expect(text()).not.toContain("Enroll in a Program");
    expect(text()).not.toContain("Create a code");
    expect(
      document.body.querySelector('button[aria-label^="End enrollment"]'),
    ).toBeNull();
  });
});

describe("Referrer", () => {
  it("shows the enrollments and share links of a referrer, and ends an enrollment", async () => {
    core[
      "POST /apps/v1/workspaces/ws_a/projects/prj_acme/enrollments/enrollment-a/end"
    ] = () => enrollmentResult;
    await open("/ws_a/prj_acme/referrers/participant-a");
    await waitFor(() => expect(text()).toContain("Enroll in Program"));
    expect(text()).toContain("Program actions");
    // The back link opens the customer's profile.
    expect(
      document.body.querySelector(
        'a[href="/ws_a/prj_acme/participants/participant-a"]',
      ),
    ).not.toBeNull();
    // Enrollments in several Programs at once.
    expect(button("Enroll in Program").disabled).toBe(false);
    expect(find("a", "http://localhost:3002/GRACE1")).toBeTruthy();
    expect(find("a", "http://localhost:3002/acme/grace")).toBeTruthy();
    click(button("End enrollment"));
    await waitFor(() =>
      expect(
        requests(
          "POST /apps/v1/workspaces/ws_a/projects/prj_acme/enrollments/enrollment-a/end",
        ),
      ).toEqual([{ query: {}, body: {} }]),
    );
    await waitFor(() => expect(text()).toContain("Enrollment ended."));
    // The participant loads again after the change.
    await waitFor(() =>
      expect(
        requests(
          "GET /apps/v1/workspaces/ws_a/projects/prj_acme/participants/participant-a",
        ),
      ).toHaveLength(2),
    );
  });

  it("enrolls the participant in a Program by its RefRef ID", async () => {
    enrollment.endsAt = at;
    core[
      "POST /apps/v1/workspaces/ws_a/projects/prj_acme/participants/participant-a/enrollments"
    ] = () => enrollmentResult;
    await open("/ws_a/prj_acme/referrers/participant-a");
    await waitFor(() => expect(text()).toContain("Spring referrals"));
    submit(button("Enroll in Program"));
    await waitFor(() =>
      expect(
        requests(
          "POST /apps/v1/workspaces/ws_a/projects/prj_acme/participants/participant-a/enrollments",
        ),
      ).toEqual([{ query: {}, body: { programId: "program-a" } }]),
    );
    await waitFor(() => expect(text()).toContain("Enrolled."));
  });

  it("creates a vanity link and shows it", async () => {
    core["POST /apps/v1/workspaces/ws_a/projects/prj_acme/referral-links"] =
      () => ({
        reflinkId: "link-b",
        refCodeId: "code-a",
        slug: "spring",
        destinationUrl: null,
      });
    await open("/ws_a/prj_acme/referrers/participant-a");
    await waitFor(() => expect(text()).toContain("Create vanity link"));
    enter(field("slug"), "spring");
    submit(button("Create vanity link"));
    await waitFor(() =>
      expect(text()).toContain("Share link: http://localhost:3002/acme/spring"),
    );
    // The taken slug clears for the next link.
    expect(field("slug").value).toBe("");
    expect(
      requests(
        "POST /apps/v1/workspaces/ws_a/projects/prj_acme/referral-links",
      ),
    ).toEqual([{ query: {}, body: { refCodeId: "code-a", slug: "spring" } }]);
  });

  it("creates a share code for a participant without one", async () => {
    core[
      "GET /apps/v1/workspaces/ws_a/projects/prj_acme/participants/participant-a"
    ] = () => ({
      participant: referrer,
      enrollments: [],
      refCodes: [],
      links: [],
      referredBy: null,
      referrals: [],
      events: [],
    });
    core["POST /apps/v1/workspaces/ws_a/projects/prj_acme/referral-codes"] =
      () => ({
        refCodeId: "code-a",
        participantId: "participant-a",
        programId: "program-a",
        code: "GRACE1",
      });
    await open("/ws_a/prj_acme/referrers/participant-a");
    await waitFor(() => expect(text()).toContain("Create share code"));
    submit(button("Create share code"));
    await waitFor(() =>
      expect(
        requests(
          "POST /apps/v1/workspaces/ws_a/projects/prj_acme/referral-codes",
        ),
      ).toEqual([
        {
          query: {},
          body: { participantId: "participant-a", programId: "program-a" },
        },
      ]),
    );
    await waitFor(() => expect(text()).toContain("Code GRACE1 created."));
  });

  it("shows no change controls to a member", async () => {
    member.role = "member";
    await open("/ws_a/prj_acme/referrers/participant-a");
    await waitFor(() => expect(text()).toContain("Spring referrals"));
    expect(text()).not.toContain("Enroll in Program");
    expect(text()).not.toContain("End enrollment");
    expect(text()).not.toContain("Create vanity link");
    expect(text()).not.toContain("Create share code");
  });
});

describe("Referrers", () => {
  it("open the Customers page's Referrers view from the old Referrers path", async () => {
    const router = await open("/ws_a/prj_acme/referrers");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        "/ws_a/prj_acme/participants",
      ),
    );
    expect(router.state.location.search).toEqual({ segment: "referrers" });
  });
});

describe("Referrals and Activity", () => {
  it("list the referrals with the referrer and the stage", async () => {
    await open("/ws_a/prj_acme/referrals");
    await waitFor(() => expect(text()).toContain("All referrals"));
    // "Purchased" is also a stat label, so wait for the row itself.
    await waitFor(() =>
      expect(
        document.body.querySelector(
          'a[href="/ws_a/prj_acme/participants/participant-a"]',
        ),
      ).not.toBeNull(),
    );
    expect(text()).toContain("Purchased");
    // With one Program, the page shows no Program column or filter.
    expect(text()).not.toContain("Spring referrals");
    expect(text()).not.toContain("All programs");
    expect(
      requests("GET /apps/v1/workspaces/ws_a/projects/prj_acme/referrals")[0]
        ?.query,
    ).toEqual({
      offset: "0",
    });
  });

  it("show the Program of each referral when the Project has several", async () => {
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/programs"] = () => [
      { ...program, enrollmentCount: 3, referralCount: 2 },
      {
        ...program,
        ...record("program-b"),
        name: "Autumn referrals",
        enrollmentCount: 0,
        referralCount: 0,
      },
    ];
    await open("/ws_a/prj_acme/referrals");
    await waitFor(() => expect(text()).toContain("Spring referrals"));
    expect(text()).toContain("All programs");
  });

  it("expand a referral row to its journey", async () => {
    await open("/ws_a/prj_acme/referrals");
    await waitFor(() =>
      expect(
        document.body.querySelector('button[aria-label="Expand row"]'),
      ).not.toBeNull(),
    );
    expect(text()).not.toContain("Journey");
    click(find<HTMLButtonElement>('button[aria-label="Expand row"]'));
    await waitFor(() => expect(text()).toContain("Journey"));
    expect(text()).toContain("invoice invoice-a");
  });

  it("show a voided reward as voided, with the amount it had", async () => {
    reward.void = rewardVoid;
    reward.netAmountMinor = "0";
    await open("/ws_a/prj_acme/referrals");
    await waitFor(() => expect(text()).toContain("Reward voided"));
    expect(text()).not.toContain("No reward yet");
    click(find<HTMLButtonElement>('button[aria-label="Expand row"]'));
    await waitFor(() => expect(text()).toContain("Journey"));
    // The journey shows the earned amount, not the net of 0 after the void.
    expect(text()).toContain("$25.00");
  });

  it("filter out the referrals of another stage of the URL", async () => {
    await open("/ws_a/prj_acme/referrals?stage=Signed%20up");
    await waitFor(() => expect(text()).toContain("No referrals match"));
    expect(text()).toContain("Stage");
  });

  it("show the referrals of the stage of the URL", async () => {
    await open("/ws_a/prj_acme/referrals?stage=Purchased");
    await waitFor(() =>
      expect(
        document.body.querySelector(
          'a[href="/ws_a/prj_acme/participants/participant-a"]',
        ),
      ).not.toBeNull(),
    );
    expect(text()).not.toContain("No referrals match");
  });

  it("open the Developers event log from the old Activity path", async () => {
    const router = await open("/ws_a/prj_acme/activity");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/ws_a/prj_acme/developers"),
    );
    expect(router.state.location.search).toEqual({ tab: "events" });
  });
});

describe("Rewards", () => {
  it("list the Rewards with money, status, and the calculation", async () => {
    await open("/ws_a/prj_acme/rewards");
    await waitFor(() => expect(text()).toContain("$25.00Cash"));
    expect(text()).toContain("Which rewards did we promise?");
    // Cash is paid by hand, and this Reward is not paid.
    expect(text()).toContain("Not paid yet");
    expect(text()).toContain("Referrer");
    expect(text()).not.toContain("Spring referrals");
    expect(text()).toContain("Earned1");
    expect(text()).toContain("Voided0");
    expect(
      document.body.querySelector(
        'a[href="/ws_a/prj_acme/participants/participant-a"]',
      ),
    ).not.toBeNull();
    click(find("button[aria-label='Expand row']"));
    await waitFor(() => expect(text()).toContain("Launch reward"));
    expect(text()).toContain("Terms v1");
    expect(text()).toContain("Fixed $25.00");
    expect(text()).toContain("$100.00 paid");
    expect(text()).toContain("1 of 1 per referred customer");
  });

  it("void a Reward for an owner, with one operation key for each retry", async () => {
    let attempts = 0;
    core[
      "POST /apps/v1/workspaces/ws_a/projects/prj_acme/rewards/reward-a/void"
    ] = () => {
      attempts += 1;
      if (attempts === 1)
        return json(503, {
          error: { code: "INTERNAL_SERVER_ERROR", message: "Try again." },
        });
      reward.void = rewardVoid;
      reward.netAmountMinor = "0";
      return { ...rewardVoid, voidId: "void-a", rewardId: "reward-a" };
    };
    // The Program counts that the Analytics page loaded before the void.
    const summary = consoleQuery(
      "ws_a",
      "analytics.summary",
      { programId: "program-a" },
      "prj_acme",
    );
    await queryClient.fetchQuery(summary);
    await open("/ws_a/prj_acme/rewards");
    await waitFor(() => expect(text()).toContain("Earned1"));
    click(find("[aria-label='Select row']"));
    await waitFor(() => expect(text()).toContain("1 reward selected"));
    // The bulk buttons load on first use.
    await waitFor(() => expect(button("Void…")).toBeTruthy());
    click(button("Void…"));
    await waitFor(() =>
      expect(text()).toContain("Void the reward of participa"),
    );
    click(find("[role='dialog'] [role='combobox']"));
    await waitFor(() => expect(find("[role='option']", "Fraud")).toBeTruthy());
    click(find("[role='option']", "Fraud"));
    enter(
      find<HTMLTextAreaElement>("[role='dialog'] textarea"),
      "Test purchase",
    );
    click(button("Void reward"));
    await waitFor(() => expect(text()).toContain("Try again."));
    click(button("Void reward"));
    await waitFor(() =>
      expect(text()).toContain("Reward voided. A void is final."),
    );
    const [first, second] = requests(
      "POST /apps/v1/workspaces/ws_a/projects/prj_acme/rewards/reward-a/void",
    );
    expect(first).toEqual({
      query: {},
      body: {
        operationKey: expect.any(String) as string,
        reasonCode: "fraud",
        reason: "Test purchase",
      },
    });
    expect(second).toEqual(first);
    // The Rewards load again and show the void.
    await waitFor(() => expect(text()).toContain("Voided1"));
    expect(text()).toContain("Earned0");
    // The Program counts load again when the Analytics page opens.
    expect(queryClient.getQueryState(summary.queryKey)?.isInvalidated).toBe(
      true,
    );
  });

  it("do not offer a void to a member", async () => {
    member.role = "member";
    await open("/ws_a/prj_acme/rewards");
    await waitFor(() => expect(text()).toContain("Earned1"));
    expect(document.body.querySelector("[aria-label='Select row']")).toBeNull();
    expect(text()).not.toContain("Void…");
  });
});

describe("Enrollment at sign-up of a Program", () => {
  const configRoute = `PUT ${acmePath}/programs/program-a/config`;
  const enrollSwitch = () =>
    find('[aria-labelledby="signup-enrollment-label"]');

  it("show the switch on by default, and turn it off with the whole config", async () => {
    let stored = program;
    core[configRoute] = (body) => {
      stored = { ...program, ...(body as Pick<typeof program, "config">) };
      return stored;
    };
    core[`GET ${acmePath}/programs/program-a`] = () => stored;
    await open("/ws_a/prj_acme/programs/program-a?tab=settings");
    await waitFor(() => expect(text()).toContain("Enroll every new customer"));
    expect(enrollSwitch().getAttribute("aria-checked")).toBe("true");
    await waitFor(() =>
      expect(enrollSwitch().hasAttribute("data-disabled")).toBe(false),
    );
    click(enrollSwitch());
    await waitFor(() =>
      expect(requests(configRoute)).toEqual([
        {
          query: {},
          body: { config: { ...program.config, enrollAtSignup: false } },
        },
      ]),
    );
    await waitFor(() =>
      expect(enrollSwitch().getAttribute("aria-checked")).toBe("false"),
    );
  });

  it("show the setting read-only to a member", async () => {
    member.role = "member";
    await open("/ws_a/prj_acme/programs/program-a?tab=settings");
    await waitFor(() => expect(text()).toContain("Enroll every new customer"));
    expect(enrollSwitch().getAttribute("aria-disabled")).toBe("true");
    click(enrollSwitch());
    expect(requests(configRoute)).toEqual([]);
  });
});

describe("Analytics", () => {
  // The fixtures are of 2026-09-28 and the page shows the last 30 days by
  // default, so the tests fix the date of today; the timers stay real.
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-10-15T12:00:00.000Z"),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("show the totals, the chart, and the breakdowns of the Project", async () => {
    await open("/ws_a/prj_acme/analytics");
    await waitFor(() =>
      expect(text()).toContain("Is the program growing, and what drives it?"),
    );
    for (const label of [
      "Referred signups",
      "Attributed revenue",
      "Return on rewards",
    ])
      expect(text()).toContain(label);
    // The breakdowns load in their own chunk, after the page. With one
    // Program they open on the referrers and offer no Program breakdown.
    await waitFor(() => expect(text()).toContain("Who drives revenue?"));
    expect(text()).not.toContain("Which Programs bring referred customers?");
    // The chart reads each value out for screen readers.
    expect(
      find('[role="group"][aria-label^="Referred signups"]').textContent,
    ).toBe("");
    // The referral list loads its five newest pages, one request each.
    expect(
      requests("GET /apps/v1/workspaces/ws_a/projects/prj_acme/referrals").map(
        (request) => request.query.offset,
      ),
    ).toEqual(["0", "50", "100", "150", "200"]);
    click(find('[role="tab"]', "Top referrers"));
    await waitFor(() => expect(text()).toContain("Who drives revenue?"));
    // The participant list of the test has no name for the referrer.
    expect(
      find('a[href="/ws_a/prj_acme/participants/participant-a"]').textContent,
    ).toContain("participan…");
  });

  it("break the totals down by Program when the Project has several", async () => {
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/programs"] = () => [
      { ...program, enrollmentCount: 3, referralCount: 2 },
      {
        ...program,
        ...record("program-b"),
        name: "Autumn referrals",
        enrollmentCount: 0,
        referralCount: 0,
      },
    ];
    await open("/ws_a/prj_acme/analytics");
    await waitFor(() =>
      expect(text()).toContain("Which Programs bring referred customers?"),
    );
    expect(text()).toContain("Spring referrals");
  });

  it("open a Program's performance link as the page with its filter", async () => {
    const router = await open("/ws_a/prj_acme/analytics/program-a/performance");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/ws_a/prj_acme/analytics"),
    );
    expect(router.state.location.search).toEqual({ program: "program-a" });
  });

  it("tell that the Project has no Program", async () => {
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/programs"] = () => [];
    await open("/ws_a/prj_acme/analytics");
    await waitFor(() =>
      expect(text()).toContain("Analytics starts with your first Program"),
    );
  });

  it("tell that analytics start with the first referral", async () => {
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/referrals"] = () => [];
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/rewards"] = () => [];
    await open("/ws_a/prj_acme/analytics");
    await waitFor(() =>
      expect(text()).toContain("Analytics starts with the first referral"),
    );
  });

  it("show the rewards of a Project with loyalty Programs only", async () => {
    // Loyalty Programs earn rewards without referrals.
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/referrals"] = () => [];
    await open("/ws_a/prj_acme/analytics");
    await waitFor(() => expect(text()).toContain("Rewards earned"));
    expect(text()).not.toContain("Analytics starts with the first referral");
  });

  it("load the Programs again when the cached list is stale", async () => {
    // The page cached no Program 1 minute ago. Then another session, which
    // this page does not see, created one.
    queryClient.setQueryData(
      consoleQuery("ws_a", "program.getAll", {}, "prj_acme").queryKey,
      [],
      { updatedAt: Date.now() - 60 * 1000 },
    );
    await open("/ws_a/prj_acme/analytics");
    await waitFor(() => expect(text()).toContain("Return on rewards"));
    expect(text()).not.toContain("Analytics starts with your first Program");
  });

  it("show the not-found view for a Project of another Workspace", async () => {
    await open("/ws_a/beta/analytics");
    await waitFor(() =>
      expect(text()).toContain("This page could not be found."),
    );
  });
});

describe("Developers", () => {
  it("show the server-event status from the newest events", async () => {
    await open("/ws_a/prj_acme/developers");
    await waitFor(() => expect(text()).toContain("no errors in the 1 newest"));
    expect(text()).toContain("Server events");
    // The only event arrived more than 24 hours ago.
    expect(text()).toContain("Quiet");
    expect(text()).toContain("RefRef does not report Widget loads yet.");
  });

  it("list the events with the participant and the processing status", async () => {
    await open("/ws_a/prj_acme/developers?tab=events");
    await waitFor(() => expect(text()).toContain("source-event-a"));
    expect(
      document.body.querySelector(
        'a[href="/ws_a/prj_acme/participants/participant-b"]',
      ),
    ).not.toBeNull();
    expect(text()).toContain("Pending");
    expect(
      requests("GET /apps/v1/workspaces/ws_a/projects/prj_acme/events")[0]
        ?.query,
    ).toEqual({
      offset: "0",
    });
  });

  it("explain an expanded event's decision with its winning touch and referrer", async () => {
    core[
      "GET /apps/v1/workspaces/ws_a/projects/prj_acme/events/event-a/diagnosis"
    ] = () => ({
      evidence: "stored_event_and_accounting",
      event: {
        id: "event-a",
        type: "purchase",
        occurredAt: at,
        receivedAt: at,
        processingState: "complete",
        processingReason: null,
        attemptCount: 1,
        nextAttemptAt: at,
      },
      attribution: [
        {
          id: "attribution-a",
          outcome: "attributed",
          reason: "referral_code_on_fact",
          method: "last_touch",
          programId: "program-a",
          referralId: "referral-a",
          evaluatedAt: at,
          touch: { id: "touch-a", kind: "code", occurredAt: at },
          touchCounts: { candidate: 2, eligible: 1, selfExcluded: 1 },
        },
      ],
      evaluations: [
        {
          id: "evaluation-a",
          programId: "program-a",
          ruleId: "rule-a",
          termsVersionId: "terms-a",
          outcome: "no_reward",
          reason: "beneficiary_cap_reached",
        },
      ],
      evaluationsLimit: 100,
      limitations: [],
    });
    core[
      "GET /apps/v1/workspaces/ws_a/projects/prj_acme/referrals/referral-a"
    ] = () => referral;
    await open("/ws_a/prj_acme/developers?tab=events");
    await waitFor(() => expect(text()).toContain("source-event-a"));
    click(find<HTMLButtonElement>('button[aria-label="Expand row"]'));
    await waitFor(() =>
      expect(text()).toContain(
        "Credited to the referral code sent with the event.",
      ),
    );
    expect(text()).toContain("Referral code on the event");
    expect(text()).toContain("not earned: the reward limit was reached");
    await waitFor(() =>
      expect(
        document.body.querySelector(
          'a[href="/ws_a/prj_acme/participants/participant-a"]',
        ),
      ).not.toBeNull(),
    );
  });

  it("filter the loaded events by the status of the URL", async () => {
    await open("/ws_a/prj_acme/developers?tab=events&status=processed");
    await waitFor(() =>
      expect(text()).toContain("No event on this page matches."),
    );
    expect(text()).not.toContain("source-event-a");
  });

  it("mask the client secret until an owner reveals it", async () => {
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/secrets"] = () => ({
      clientId: "client-a",
      clientSecret: "secret-a",
    });
    await open("/ws_a/prj_acme/developers?tab=secrets");
    await waitFor(() => expect(text()).toContain("client-a"));
    expect(text()).not.toContain("secret-a");
    click(find('button[aria-label="Reveal Client secret"]'));
    expect(text()).toContain("secret-a");
  });

  it("rotate the client secret after a confirmation and show the new one", async () => {
    let secret = "secret-a";
    core["GET /apps/v1/workspaces/ws_a/projects/prj_acme/secrets"] = () => ({
      clientId: "client-a",
      clientSecret: secret,
    });
    core["POST /apps/v1/workspaces/ws_a/projects/prj_acme/secrets/rotate"] =
      () => {
        secret = "secret-b";
        return { clientId: "client-a", clientSecret: secret };
      };
    await open("/ws_a/prj_acme/developers?tab=secrets");
    await waitFor(() => expect(text()).toContain("client-a"));
    click(button("Rotate secret"));
    await waitFor(() => expect(text()).toContain("stops working at once"));
    expect(
      requests(
        "POST /apps/v1/workspaces/ws_a/projects/prj_acme/secrets/rotate",
      ),
    ).toEqual([]);
    click(find('[role="alertdialog"] button', "Rotate secret"));
    await waitFor(() =>
      expect(
        find<HTMLInputElement>('input[readonly][value="secret-b"]').value,
      ).toBe("secret-b"),
    );
    expect(text()).toContain("New client secret");
    click(button("Done"));
    await waitFor(() => expect(text()).not.toContain("New client secret"));
  });

  it("do not request the Project secrets for a member", async () => {
    member.role = "member";
    await open("/ws_a/prj_acme/developers?tab=secrets");
    await waitFor(() =>
      expect(text()).toContain(
        "Only a Workspace owner or admin can view Project credentials",
      ),
    );
    expect(
      requests("GET /apps/v1/workspaces/ws_a/projects/prj_acme/secrets"),
    ).toEqual([]);
  });

  it("list the Workspace API keys with their environment", async () => {
    await open("/ws_a/prj_acme/developers?tab=api-keys");
    await waitFor(() => expect(text()).toContain("Production backend"));
    expect(text()).toContain("Live");
    expect(text()).toContain("rr_live_ab");
  });
});

describe("Global search", () => {
  it("finds participants, Programs, and settings pages, and opens one", async () => {
    const router = await open("/ws_a/prj_acme/programs");
    await waitFor(() => expect(text()).toContain("Spring referrals"));
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "k", metaKey: true }),
      );
    });
    // The dialog loads on the first open.
    const selector =
      'input[placeholder="Search participants, programs, and settings..."]';
    await waitFor(() =>
      expect(document.body.querySelector(selector)).not.toBeNull(),
    );
    const input = find<HTMLInputElement>(selector);
    enter(input, "secrets");
    await waitFor(() => expect(text()).toContain("Project Secrets"));
    expect(text()).toContain("Grace");
    expect(text()).toContain("individual · ID: participant-a");
    expect(
      requests("GET /apps/v1/workspaces/ws_a/projects/prj_acme/search"),
    ).toEqual([{ query: { query: "secrets" }, body: undefined }]);
    click(find('[cmdk-item=""]', "Project Secrets"));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        "/ws_a/prj_acme/settings/secrets",
      ),
    );
  });
});

/** A `listMembers` call of the members card for one Workspace. */
const membersOf = (organizationId: string) =>
  expect.objectContaining({
    query: expect.objectContaining({ organizationId }) as unknown,
  }) as unknown;

describe("Workspace in the URL", () => {
  it("opens the default Project of the last-used Workspace from the root", async () => {
    const router = await open("/");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/ws_a/prj_acme/home"),
    );
    expect(requests("GET /apps/v1/workspaces/ws_a/projects")).not.toEqual([]);
  });

  it("shows the not-found view for an unknown Workspace slug, and sends no Console request", async () => {
    await open("/zeta/acme/home");
    await waitFor(() =>
      expect(text()).toContain("This page could not be found."),
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(authClient.organization.setActive).not.toHaveBeenCalled();
  });

  it("shows the not-found view for a Project that core does not find in the Workspace of the URL", async () => {
    core["GET /apps/v1/workspaces/ws_a/projects/gone"] = () =>
      json(404, {
        error: { code: "NOT_FOUND", message: "Project not found." },
      });
    await open("/ws_a/gone/home");
    await waitFor(() =>
      expect(text()).toContain("This page could not be found."),
    );
    expect(requests("GET /apps/v1/workspaces/ws_a/projects/gone")).toEqual([
      { query: {}, body: undefined },
    ]);
  });

  it("manages the members of the Workspace of the URL, not the session's active one", async () => {
    // The session's last-used Workspace is Alpha (another tab may have set
    // it); the page names Bravo, so the cards must read and change Bravo.
    await open("/ws_b/settings/members");
    await waitFor(() =>
      expect(authClient.organization.listMembers).toHaveBeenCalledWith(
        membersOf("ws_b"),
      ),
    );
    expect(authClient.organization.listMembers).not.toHaveBeenCalledWith(
      membersOf("ws_a"),
    );
  });

  it("shows the Workspace members page under the Workspace URL", async () => {
    await open("/ws_a/settings/members");
    await waitFor(() =>
      expect(text()).toContain("Manage workspace members and invitations"),
    );
    expect(find("a", "Team").getAttribute("href")).toBe(
      "/ws_a/settings/members",
    );
    expect(find("a", "API").getAttribute("href")).toBe(
      "/ws_a/settings/api-keys",
    );
    expect(find("a", "Back to app").getAttribute("href")).toBe("/ws_a");
    await waitFor(() =>
      expect(authClient.organization.listMembers).toHaveBeenCalledWith(
        membersOf("ws_a"),
      ),
    );
  });

  it("puts the search at the top of the sidebar, and Settings in Setup", async () => {
    await open("/ws_a/prj_acme/home");
    await waitFor(() => expect(text()).toContain("Ada"));
    const search = document.body.querySelector(
      '[data-sidebar="sidebar"] [data-search-trigger]',
    );
    expect(search?.textContent).toContain("Search");
    expect(find("a", "Settings").getAttribute("href")).toBe(
      "/ws_a/prj_acme/settings/general",
    );
  });

  it("opens both settings entries from the avatar menu, links each Workspace of its switcher to its URL, and marks the Workspace of the URL", async () => {
    await open("/ws_a/prj_acme/home");
    await waitFor(() => expect(text()).toContain("Ada"));
    // With two Workspaces, the trigger shows the initials, the name, and the
    // Workspace of the URL.
    click(find<HTMLButtonElement>("button", "AAdaAlpha"));
    await waitFor(() => expect(text()).toContain("Account settings"));
    expect(find("a", "Account settings").getAttribute("href")).toBe(
      "/settings/account/profile",
    );
    expect(find("a", "Workspace settings").getAttribute("href")).toBe(
      "/ws_a/settings/general",
    );
    // An owner can invite from the menu.
    await waitFor(() =>
      expect(find("a", "Invite members").getAttribute("href")).toBe(
        "/ws_a/settings/members",
      ),
    );
    click(find('[aria-label="Switch Workspace, current: Alpha"]'));
    await waitFor(() => expect(text()).toContain("Bravo"));
    expect(find("a", "AAlpha").getAttribute("href")).toBe("/ws_a");
    expect(find("a", "BBravo").getAttribute("href")).toBe("/ws_b");
    expect(find("a", "AAlpha").querySelector("svg")).not.toBeNull();
    expect(find("a", "BBravo").querySelector("svg")).toBeNull();
  });

  it("makes the Workspace of the URL the last-used one when it is another", async () => {
    core["GET /apps/v1/workspaces/ws_b/projects"] = () => [];
    const router = await open("/ws_b");
    // A Workspace without a Project opens its Projects page.
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/ws_b/projects"),
    );
    expect(authClient.organization.setActive).toHaveBeenCalledExactlyOnceWith({
      organizationId: "ws_b",
    });
  });

  it("keeps the Workspace in the Live and Sandbox links, on the same section", async () => {
    await open("/ws_a/prj_acme/referrals");
    await waitFor(() =>
      expect(find('[aria-label="Environment"] a', "Sandbox")).toBeDefined(),
    );
    expect(
      find('[aria-label="Environment"] a', "Sandbox").getAttribute("href"),
    ).toBe("/ws_a/prj_acme_sandbox/referrals");
    expect(
      find('[aria-label="Environment"] a', "Live").getAttribute("href"),
    ).toBe("/ws_a/prj_acme/referrals");
  });

  it("does not set the last-used Workspace active again", async () => {
    await open("/ws_a/prj_acme/home");
    await waitFor(() =>
      expect(
        requests("GET /apps/v1/workspaces/ws_a/projects/prj_acme"),
      ).not.toEqual([]),
    );
    expect(authClient.organization.setActive).not.toHaveBeenCalled();
  });
});
