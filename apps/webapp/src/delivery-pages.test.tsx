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
vi.mock("./lib/auth-client", () => ({ authClient }));

import { queryClient } from "./lib/query-client";
import { App, createAppRouter } from "./router";

// Fixtures in the wire form of the Console contracts.
const at = "2026-09-28T10:11:12.345Z";
const record = (id: string, projectId = "prj_acme") => ({
  id,
  projectId,
  createdAt: at,
  updatedAt: at,
});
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
const sandbox = {
  ...project,
  id: "prj_acme_sandbox",
  environment: "sandbox",
  liveProjectId: "prj_acme",
  slug: "acme-sandbox",
};
const program = {
  ...record("program-a"),
  kind: "referral",
  name: "Spring referrals",
  status: "active",
  startDate: null,
  endDate: null,
  config: null,
};
const rule = (id: string, beneficiaryRole: string) => ({
  ...record(id),
  programId: "program-a",
  eventType: "purchase",
  beneficiaryRole,
  purpose: "primary",
  name: `${beneficiaryRole} reward`,
  initialEffectiveAt: at,
});
const terms = (ruleId: string, benefitKind: string, version = 1) => ({
  ...record(`terms-${ruleId}-${version}`),
  ruleId,
  programId: "program-a",
  beneficiaryRole: benefitKind === "cash" ? "referrer" : "referee",
  benefitKind,
  version,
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
  changeNote: "Launch",
});
const deliverySettings = (fields: Record<string, unknown> = {}) => ({
  programId: "program-a",
  cashMethod: "manual",
  creditMethod: "operator",
  discountMethod: "operator",
  customMethod: "operator",
  options: {
    cash: ["manual"],
    credit: ["operator", "manual"],
    discount: ["operator", "manual"],
    custom: ["operator", "manual"],
  },
  updatedAt: null,
  ...fields,
});
const participant = (id: string, name: string) => ({
  ...record(id),
  kind: "individual",
  externalId: `ext-${id}`,
  name,
  email: null,
  isReferrer: true,
  isReferee: true,
});
const delivery = (fields: Record<string, unknown> = {}) => ({
  method: "manual",
  status: "pending",
  reason: "awaiting_operator",
  ...fields,
});
/** A Reward whose delivery has `fields`, with the same status on the Reward. */
const reward = (
  id: string,
  amountMinor: string | null,
  benefitKind: string,
  fields: Record<string, unknown> = {},
) => {
  const ofDelivery = delivery(fields);
  return {
    ...record(id),
    evaluationId: `evaluation-${id}`,
    participantId: "participant-b",
    programId: "program-a",
    ruleId: "rule-cash",
    termsVersionId: "terms-rule-cash-1",
    allowanceId: null,
    beneficiaryRole: "referrer",
    beneficiaryParticipantId: "participant-a",
    benefitKind,
    amountMinor,
    currency: amountMinor === null ? null : "USD",
    currencyExponent: amountMinor === null ? null : 2,
    typedBenefitSnapshot: amountMinor === null ? { rateBps: 1500 } : null,
    purchaseId: null,
    void: null,
    netAmountMinor: amountMinor,
    fulfillmentStatus: ofDelivery.status,
    fulfillment: null,
    revocation: null,
    delivery: ofDelivery,
  };
};
/** A statement that a Console user recorded by hand. */
const byHand = (id: string) => ({
  id,
  externalReference: null,
  occurredAt: at,
  actor: "user:user-a",
});
const waitingCredit = reward("reward-waiting", "2000", "credit", {
  method: "operator",
});
const grantedDiscount = {
  ...reward("reward-discount", null, "discount", {
    method: "operator",
    status: "fulfilled",
    reason: null,
  }),
  fulfillment: { ...byHand("fulfillment-discount"), actor: "system:webhook" },
};
const cashPaid = {
  ...reward("reward-paid", "3000", "cash", {
    status: "fulfilled",
    reason: null,
  }),
  fulfillment: byHand("fulfillment-paid"),
};
const cashByHand = reward("reward-by-hand", "4000", "cash");
/** A discount that the operator grants by hand, with this delivery status. */
const grantByHand = (status: string) => ({
  ...reward("reward-grant", null, "discount", {
    status,
    reason: status === "pending" ? "awaiting_operator" : null,
  }),
  typedBenefitSnapshot: { rateBps: 2500 },
  fulfillment: status === "pending" ? null : byHand("fulfillment-grant"),
});
/** The grant by hand, voided after the grant. */
const grantToTakeBack = {
  ...grantByHand("revocation_pending"),
  void: {
    id: "void-grant",
    reasonCode: "duplicate",
    reason: "Second account.",
    actor: "user:user-a",
    voidedAt: at,
  },
};

const workspacePath = "/apps/v1/workspaces/ws_a";
const projectPath = `${workspacePath}/projects/prj_acme`;

/** Core: a handler for each `METHOD /apps/v1/...` route of the test. */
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
  const result = handler(body, url);
  return Promise.resolve(
    result instanceof Response ? result : json(200, result),
  );
});
/** The requests that core received for `METHOD /apps/v1/...`. */
const calls = (route: string) =>
  fetch.mock.calls.flatMap(([input, init]) =>
    `${init?.method ?? "GET"} ${urlOf(input).pathname}` === route
      ? [{ url: urlOf(input), body: init?.body }]
      : [],
  );
/** The bodies that core received for `METHOD /apps/v1/...`. */
const bodies = (route: string) =>
  calls(route).flatMap(({ body }) =>
    typeof body === "string" ? [JSON.parse(body) as unknown] : [],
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
  scope: ParentNode = document.body,
): Element {
  const found = [...scope.querySelectorAll<Element>(selector)].find(
    (element) => label === undefined || element.textContent.trim() === label,
  );
  if (!found) throw new Error(`No ${selector} ${label ?? ""}`);
  return found;
}
const button = (label: string, scope?: ParentNode) =>
  find<HTMLButtonElement>("button", label, scope);
const radio = (label: string) => find(`[role="radio"][aria-label="${label}"]`);
/** The text of the elements that `attribute` of `element` names by id. */
const namedBy = (element: Element, attribute: string) =>
  (element.getAttribute(attribute) ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent ?? `#${id}?`)
    .join(" ");
/** The radio group whose `aria-labelledby` names the text `label`. */
const group = (label: string) => {
  const found = [
    ...document.body.querySelectorAll('[role="radiogroup"][aria-labelledby]'),
  ].find((element) => namedBy(element, "aria-labelledby") === label);
  if (!found) throw new Error(`No radio group named ${label}`);
  return found;
};
const click = (element: HTMLElement) => act(() => element.click());
/** The table row that shows `content`. */
const row = (content: string) => {
  const found = [...document.body.querySelectorAll("tbody tr")].find((tr) =>
    tr.textContent.includes(content),
  );
  if (!found) throw new Error(`No row ${content}`);
  return found;
};
/** The `header` cell of the row that shows `content`. */
const cellOf = (content: string, header: string) => {
  const index = [...document.body.querySelectorAll("thead th")].findIndex(
    (th) => th.textContent.trim() === header,
  );
  const found = row(content).querySelectorAll("td")[index];
  if (!found) throw new Error(`No ${header} cell in the row ${content}`);
  return found;
};
/** The text of the `header` cell of the row that shows `content`. */
const cell = (content: string, header: string) =>
  cellOf(content, header).textContent.trim();
/** Expands the row that shows `content`. */
const expand = (content: string) =>
  click(find("button[aria-label='Expand row']", undefined, row(content)));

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
    [`GET ${workspacePath}/projects`]: () => [
      { ...project, sandbox: { id: sandbox.id, slug: sandbox.slug } },
    ],
    [`GET ${projectPath}`]: () => ({
      ...project,
      counterpartId: "prj_acme_sandbox",
    }),
    [`GET ${projectPath}/programs`]: () => [
      { ...program, enrollmentCount: 3, referralCount: 2 },
    ],
    [`GET ${projectPath}/programs/program-a`]: () => program,
    [`GET ${projectPath}/programs/program-a/benefit-rules`]: () => [
      rule("rule-cash", "referrer"),
      rule("rule-credit", "referee"),
    ],
    [`GET ${projectPath}/benefit-rules/rule-cash/terms`]: () => [
      terms("rule-cash", "cash"),
    ],
    // The newest version decides the kind: the rule paid a discount before.
    [`GET ${projectPath}/benefit-rules/rule-credit/terms`]: () => [
      terms("rule-credit", "credit", 2),
      terms("rule-credit", "discount", 1),
    ],
    [`GET ${projectPath}/programs/program-a/delivery-settings`]: () =>
      deliverySettings(),
    [`GET ${projectPath}/participants`]: () => [
      participant("participant-a", "Ana"),
      participant("participant-b", "Ben"),
    ],
    [`GET ${projectPath}/rewards`]: () => [
      waitingCredit,
      grantedDiscount,
      cashPaid,
      cashByHand,
    ],
    [`GET ${projectPath}/purchases`]: () => [],
    [`GET ${projectPath}/reward-adjustments`]: () => [],
  };
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container?.remove();
  vi.unstubAllGlobals();
});

describe("Program delivery settings", () => {
  const settingsPath = `${projectPath}/programs/program-a/delivery-settings`;
  const openSettings = async () => {
    await open("/ws_a/prj_acme/programs/program-a?tab=settings");
    await waitFor(() => expect(text()).toContain("Save delivery"));
  };

  it("offers the methods of each kind that the rules pay", async () => {
    await openSettings();
    expect(text()).toContain(
      "A change applies to rewards earned after you save it",
    );
    // The rules pay account credit and cash; no rule pays a discount now.
    // Each group is named by its row label and described by its help.
    const credit = group("Account credit");
    expect(namedBy(credit, "aria-describedby")).toBe(
      "Credit on the customer's account in your product.",
    );
    expect(() => group("Discount")).toThrow();
    // A label names a field, never the group: no `for` of a group.
    expect(
      document.body.querySelector(`label[for="${credit.id || "-"}"]`),
    ).toBeNull();
    expect(
      [...credit.querySelectorAll('[role="radio"]')].map((item) =>
        item.getAttribute("aria-label"),
      ),
    ).toEqual(["Through your product (webhook)", "Record by hand"]);
    expect(
      radio("Through your product (webhook)").getAttribute("aria-checked"),
    ).toBe("true");
    // The operator pays cash and records it: cash has one method.
    expect(
      [...group("Cash").querySelectorAll('[role="radio"]')].map((item) =>
        item.getAttribute("aria-label"),
      ),
    ).toEqual(["Paid by you, recorded by hand"]);
    expect(
      radio("Paid by you, recorded by hand").getAttribute("aria-checked"),
    ).toBe("true");
    expect(button("Save delivery").disabled).toBe(true);
  });

  it("saves only the method that changed", async () => {
    core[`PUT ${settingsPath}`] = () =>
      deliverySettings({ creditMethod: "manual", updatedAt: at });
    await openSettings();
    click(radio("Record by hand"));
    await waitFor(() => expect(button("Save delivery").disabled).toBe(false));
    click(button("Save delivery"));
    await waitFor(() =>
      expect(bodies(`PUT ${settingsPath}`)).toEqual([
        { creditMethod: "manual" },
      ]),
    );
    await waitFor(() =>
      expect(text()).toContain(
        "Delivery saved. It applies to rewards earned from now on.",
      ),
    );
  });

  it("shows a member the delivery without changes", async () => {
    member.role = "member";
    await open("/ws_a/prj_acme/programs/program-a?tab=settings");
    await waitFor(() =>
      expect(radio("Record by hand").getAttribute("aria-disabled")).toBe(
        "true",
      ),
    );
    expect(text()).toContain("Only a Workspace owner or admin can change it.");
    expect(text()).not.toContain("Save delivery");
  });

  it("asks for a reward rule first", async () => {
    core[`GET ${projectPath}/programs/program-a/benefit-rules`] = () => [];
    await open("/ws_a/prj_acme/programs/program-a?tab=settings");
    await waitFor(() =>
      expect(text()).toContain("This Program has no reward rules yet."),
    );
    expect(text()).not.toContain("Save delivery");
  });

  it("shows why the delivery did not load, never that the Program has no rules", async () => {
    // A rule whose terms do not load would hide what it pays.
    core[`GET ${projectPath}/benefit-rules/rule-credit/terms`] = () =>
      json(404, {
        error: { code: "NOT_FOUND", message: "Benefit rule not found." },
      });
    await open("/ws_a/prj_acme/programs/program-a?tab=settings");
    await waitFor(() =>
      expect(find('[role="alert"]').textContent).toBe(
        "Benefit rule not found.",
      ),
    );
    expect(text()).not.toContain("This Program has no reward rules yet.");
    expect(text()).not.toContain("Save delivery");
  });

  it("shows why the delivery settings did not load", async () => {
    core[`GET ${settingsPath}`] = () =>
      json(403, { error: { code: "FORBIDDEN", message: "Not allowed." } });
    await open("/ws_a/prj_acme/programs/program-a?tab=settings");
    await waitFor(() =>
      expect(find('[role="alert"]').textContent).toBe("Not allowed."),
    );
    expect(text()).not.toContain("Save delivery");
  });
});

describe("Delivery on the Rewards page", () => {
  it("shows the status of each delivery in the words of its method", async () => {
    await open("/ws_a/prj_acme/rewards");
    await waitFor(() => expect(text()).toContain("$20.00"));
    expect(cell("$20.00", "Delivery")).toBe(
      "Not granted yetThrough your product",
    );
    expect(cell("15% off", "Delivery")).toBe("GrantedThrough your product");
    expect(cell("$30.00", "Delivery")).toBe("PaidBy hand");
    expect(cell("$40.00", "Delivery")).toBe("Not paid yetBy hand");
    // The tooltip says why a delivery waits.
    expect(
      find("[title]", undefined, cellOf("$20.00", "Delivery")).getAttribute(
        "title",
      ),
    ).toBe("It waits for your product to confirm the grant.");
    expect(
      find("[title]", undefined, cellOf("$40.00", "Delivery")).getAttribute(
        "title",
      ),
    ).toBe("It waits for you to record it.");
  });

  it("filters the rewards by the status of their delivery, in words of every method", async () => {
    await open("/ws_a/prj_acme/rewards?delivery=fulfilled");
    // A paid cash reward and a granted discount are both done.
    await waitFor(() => expect(row("$30.00")).toBeTruthy());
    expect(row("15% off")).toBeTruthy();
    expect(() => row("$20.00")).toThrow();
    // The filter's menu loads after the page.
    await waitFor(() =>
      expect(find('[aria-label="Delivery"]').textContent).toContain("Done"),
    );
    click(find('[aria-label="Delivery"]'));
    await waitFor(() =>
      expect(find('[role="option"]', "Waiting")).toBeTruthy(),
    );
    expect(
      [...document.body.querySelectorAll('[role="option"]')].map((option) =>
        option.textContent.trim(),
      ),
    ).toEqual([
      "Any delivery",
      "Waiting",
      "Done",
      "Cancelled",
      "To take back",
      "Taken back",
    ]);
    click(find('[role="option"]', "Waiting"));
    await waitFor(() => expect(row("$20.00")).toBeTruthy());
    expect(() => row("$30.00")).toThrow();
  });

  it("marks cash that the operator paid as paid", async () => {
    core[`POST ${projectPath}/rewards/reward-by-hand/fulfillment`] = () => ({
      ...cashByHand,
      fulfillmentStatus: "fulfilled",
    });
    await open("/ws_a/prj_acme/rewards");
    await waitFor(() => expect(text()).toContain("$40.00"));
    expand("$40.00");
    await waitFor(() => expect(button("Mark paid")).toBeTruthy());
    expect(text()).toContain("Paid by you, recorded by hand");
    click(button("Mark paid"));
    await waitFor(() =>
      expect(
        bodies(`POST ${projectPath}/rewards/reward-by-hand/fulfillment`),
      ).toEqual([{}]),
    );
    await waitFor(() => expect(text()).toContain("Marked as paid."));
  });

  it("marks a reward that the operator granted as granted", async () => {
    core[`GET ${projectPath}/rewards`] = () => [grantByHand("pending")];
    core[`POST ${projectPath}/rewards/reward-grant/fulfillment`] = () =>
      grantByHand("fulfilled");
    await open("/ws_a/prj_acme/rewards");
    await waitFor(() => expect(text()).toContain("25% off"));
    expect(cell("25% off", "Delivery")).toBe("Not granted yetBy hand");
    expand("25% off");
    await waitFor(() => expect(button("Mark granted")).toBeTruthy());
    expect(text()).toContain("Record by hand");
    click(button("Mark granted"));
    await waitFor(() =>
      expect(
        bodies(`POST ${projectPath}/rewards/reward-grant/fulfillment`),
      ).toEqual([{}]),
    );
    await waitFor(() => expect(text()).toContain("Marked as granted."));
  });

  it("marks a voided reward that the operator took back as taken back", async () => {
    core[`GET ${projectPath}/rewards`] = () => [grantToTakeBack];
    core[`POST ${projectPath}/rewards/reward-grant/revocation`] = () => ({
      ...grantToTakeBack,
      fulfillmentStatus: "revoked",
    });
    await open("/ws_a/prj_acme/rewards?status=all");
    await waitFor(() => expect(text()).toContain("25% off"));
    expect(cell("25% off", "Delivery")).toBe("Take backBy hand");
    expand("25% off");
    await waitFor(() => expect(button("Mark taken back")).toBeTruthy());
    click(button("Mark taken back"));
    await waitFor(() =>
      expect(
        bodies(`POST ${projectPath}/rewards/reward-grant/revocation`),
      ).toEqual([{}]),
    );
    await waitFor(() => expect(text()).toContain("Marked as taken back."));
  });

  it("shows a paid cash reward with who recorded the payment", async () => {
    await open("/ws_a/prj_acme/rewards");
    await waitFor(() => expect(text()).toContain("$30.00"));
    expand("$30.00");
    await waitFor(() =>
      expect(text()).toContain("Paid by you, recorded by hand"),
    );
    expect(text()).toContain("by a Console user");
    expect(() => button("Mark paid")).toThrow();
  });

  it("tells to check the payment records before a void", async () => {
    core[`GET ${projectPath}/rewards`] = () => [cashPaid];
    await open("/ws_a/prj_acme/rewards");
    await waitFor(() => expect(text()).toContain("$30.00"));
    expand("$30.00");
    await waitFor(() => expect(button("Void reward…")).toBeTruthy());
    click(button("Void reward…"));
    await waitFor(() =>
      expect(text()).toContain(
        "Check your payment records for money already paid.",
      ),
    );
  });

  it("offers a member no payment, grant, or take-back", async () => {
    core[`GET ${projectPath}/rewards`] = () => [
      waitingCredit,
      cashByHand,
      grantToTakeBack,
    ];
    member.role = "member";
    await open("/ws_a/prj_acme/rewards?status=all");
    await waitFor(() => expect(text()).toContain("$20.00"));
    // Each row expands to its delivery, with no action for a member.
    for (const [content, detail, action] of [
      ["$20.00", "Through your product (webhook)", "Mark granted"],
      ["$40.00", "Paid by you, recorded by hand", "Mark paid"],
      ["25% off", "Record by hand", "Mark taken back"],
    ] as const) {
      expand(content);
      await waitFor(() => expect(text()).toContain(detail));
      expect(() => button(action)).toThrow();
    }
  });

  it("tells that the operator granted a reward by hand, not the product", async () => {
    core[`GET ${projectPath}/rewards`] = () => [grantByHand("fulfilled")];
    await open("/ws_a/prj_acme/rewards");
    await waitFor(() => expect(text()).toContain("25% off"));
    expect(cell("25% off", "Delivery")).toBe("GrantedBy hand");
    expect(
      find("[title]", undefined, cellOf("25% off", "Delivery")).getAttribute(
        "title",
      ),
    ).toBe("You recorded that you granted it by hand.");
  });
});
