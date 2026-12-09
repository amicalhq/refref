// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryHistory } from "@tanstack/react-router";
import { defaultWidgetConfig } from "@refref/types";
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
const unit = (
  key: string,
  name: string,
  namePlural: string,
  archivedAt: string | null = null,
) => ({
  ...record(`unit-${key}`),
  key,
  name,
  namePlural,
  archivedAt,
  ruleCount: 0,
  programCount: 0,
});
const storage = unit("storage_mb", "MB of storage", "MB of storage");
const legacy = unit("legacy_credits", "legacy credit", "legacy credits", at);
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
    widgetConfig: {
      ...defaultWidgetConfig,
      title: "Stored title",
      subtitle: "Stored subtitle",
      shareMessage: "Join me",
    },
  },
};
const cashRule = {
  ...record("rule-a"),
  programId: "program-a",
  eventType: "purchase",
  beneficiaryRole: "referrer",
  purpose: "primary",
  name: "Launch reward",
  initialEffectiveAt: at,
};
const customRule = { ...cashRule, ...record("rule-c"), name: "Storage bonus" };
const cashTerms = {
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
const customTerms = {
  ...cashTerms,
  ...record("terms-c"),
  ruleId: "rule-c",
  benefitKind: "custom",
  calculation: "fixed_quantity",
  fixedAmountMinor: null,
  currency: null,
  currencyExponent: null,
  customUnitId: "unit-storage_mb",
  unit: {
    key: "storage_mb",
    name: "MB of storage",
    namePlural: "MB of storage",
  },
  quantity: 500,
  maxRewardsPerBeneficiary: 32,
};
const published = {
  ruleId: "rule-b",
  termsVersionId: "terms-b",
  version: 1,
  publishedAt: at,
  effectiveAt: at,
};
const participant = (id: string, externalId: string, name: string | null) => ({
  ...record(id),
  kind: "individual",
  externalId,
  name,
  email: null,
  isReferrer: false,
  isReferee: false,
});
const cashReward = {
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
  purchaseId: null,
  void: null,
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
const customReward = {
  ...cashReward,
  ...record("reward-c"),
  evaluationId: "evaluation-c",
  ruleId: "rule-c",
  termsVersionId: "terms-c",
  beneficiaryParticipantId: "participant-c",
  benefitKind: "custom",
  amountMinor: null,
  currency: null,
  currencyExponent: null,
  netAmountMinor: null,
  typedBenefitSnapshot: {
    kind: "fixed_quantity",
    quantity: 500,
    customUnitId: "unit-storage_mb",
    unitKey: "storage_mb",
    unitName: "MB of storage",
    unitNamePlural: "MB of storage",
    validityDays: null,
  },
  fulfillmentStatus: "pending",
  delivery: {
    ...cashReward.delivery,
    method: "operator",
    reason: "awaiting_operator",
  },
};
const statement = {
  id: "statement-a",
  externalReference: null,
  occurredAt: at,
  actor: "user:user-a",
};

const projectPath = "/apps/v1/workspaces/ws_a/projects/prj_acme";
const unitsPath = `${projectPath}/custom-units`;
const rulesPath = `${projectPath}/benefit-rules`;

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
/** The requests that core received for `METHOD /apps/v1/...`. */
const calls = (route: string) =>
  fetch.mock.calls.filter(
    ([input, init]) =>
      `${init?.method ?? "GET"} ${urlOf(input).pathname}` === route,
  );
/** The bodies that core received for `METHOD /apps/v1/...`. */
const bodies = (route: string) =>
  calls(route).flatMap(([, init]) =>
    typeof init?.body === "string" ? [JSON.parse(init.body) as unknown] : [],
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
const button = (label: string) => find<HTMLButtonElement>("button", label);
/** The button whose text includes `content`. */
const buttonWith = (content: string) => {
  const found = [...document.body.querySelectorAll("button")].find((element) =>
    element.textContent.includes(content),
  );
  if (!found) throw new Error(`No button ${content}`);
  return found;
};
/** The form field with `name`, in `scope` when it is given. */
const field = <Field extends HTMLInputElement | HTMLSelectElement>(
  name: string,
  scope?: ParentNode,
) => find<Field>(`[name="${name}"]`, undefined, scope);
const click = (element: HTMLElement) => act(() => element.click());
/** Enters a value, as React sees it for a controlled input or select. */
function enter(element: HTMLInputElement | HTMLSelectElement, value: string) {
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
function submit(element: HTMLElement) {
  const form = element.closest("form");
  if (!form) throw new Error("No form");
  act(() => {
    form.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });
}
/** The table row that shows `content`. */
const row = (content: string) => {
  const found = [...document.body.querySelectorAll("tbody tr")].find((tr) =>
    tr.textContent.includes(content),
  );
  if (!found) throw new Error(`No row ${content}`);
  return found;
};
/** The text of the `header` cell of the row that shows `content`. */
const cell = (content: string, header: string) => {
  const index = [...document.body.querySelectorAll("thead th")].findIndex(
    (th) => th.textContent.trim() === header,
  );
  return row(content).querySelectorAll("td")[index]?.textContent.trim();
};
/** The text of the selected option of a select. */
const selected = (select: HTMLSelectElement) =>
  select.selectedOptions[0]?.textContent;

/** Opens the new rule card of Program A, and returns its form. */
async function newRule() {
  await open("/ws_a/prj_acme/programs/program-a?tab=rules");
  await waitFor(() => expect(field("amount").value).toBe("25.00"));
  click(button("Add reward rule"));
  const form = field("changeNote").closest("form");
  if (!form) throw new Error("No new rule form");
  enter(field("name", form), "Storage bonus");
  enter(field("kind", form), "custom");
  await waitFor(() => expect(field("customUnit", form)).toBeTruthy());
  return form;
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
  Element.prototype.scrollIntoView = () => {};
});

let units: ReturnType<typeof unit>[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetch);
  queryClient.clear();
  member.role = "owner";
  units = [storage, legacy];
  core = {
    "GET /apps/v1/workspaces/ws_a/projects": () => [
      { ...project, sandbox: { id: "prj_acme_sandbox", slug: "acme-sandbox" } },
    ],
    [`GET ${projectPath}`]: () => ({
      ...project,
      counterpartId: "prj_acme_sandbox",
    }),
    [`GET ${projectPath}/programs`]: () => [
      { ...program, enrollmentCount: 3, referralCount: 2 },
    ],
    [`GET ${projectPath}/programs/program-a`]: () => program,
    [`GET ${projectPath}/programs/program-a/benefit-rules`]: () => [cashRule],
    [`GET ${rulesPath}/rule-a/terms`]: () => [cashTerms],
    [`GET ${rulesPath}/rule-c/terms`]: () => [customTerms],
    [`GET ${unitsPath}`]: () => units,
    [`GET ${projectPath}/participants`]: () => [
      participant("participant-a", "ext-grace", "Grace"),
      participant("participant-b", "ext-ben", "Ben"),
      participant("participant-c", "ext-cleo", "Cleo"),
    ],
    [`GET ${projectPath}/rewards`]: () => [cashReward, customReward],
    [`GET ${projectPath}/purchases`]: () => [],
    [`GET ${projectPath}/reward-evaluations`]: () => [],
    [`GET ${projectPath}/reward-adjustments`]: () => [],
    [`GET ${projectPath}/referrals`]: () => [],
  };
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  container?.remove();
  vi.unstubAllGlobals();
});

describe("A custom reward rule", () => {
  it("creates a rule of a quantity of an existing unit, with a limit", async () => {
    core[`POST ${rulesPath}`] = () => published;
    const form = await newRule();
    const picker = field<HTMLSelectElement>("customUnit", form);
    // An archived unit is not offered to a new rule.
    await waitFor(() =>
      expect([...picker.options].map((option) => option.textContent)).toEqual([
        "pick a unit",
        "MB of storage",
        "Create a unit…",
      ]),
    );
    expect(find("a", "Manage units", form).getAttribute("href")).toBe(
      "/ws_a/prj_acme/settings/custom-units",
    );
    enter(picker, "storage_mb");
    enter(field("quantity", form), "500");
    enter(field("limit", form), "capped");
    enter(field("maxRewards", form), "32");
    expect(form.textContent).toContain("32 times");
    enter(field("changeNote", form), "Launch");
    submit(button("Create reward rule"));
    await waitFor(() => expect(bodies(`POST ${rulesPath}`)).toHaveLength(1));
    const [body] = bodies(`POST ${rulesPath}`);
    expect(body).toMatchObject({
      programId: "program-a",
      name: "Storage bonus",
      eventType: "purchase",
      beneficiaryRole: "referrer",
      terms: {
        benefitKind: "custom",
        calculation: "fixed_quantity",
        quantity: 500,
        unitKey: "storage_mb",
        maxRewardsPerBeneficiary: 32,
        durationMode: "once",
        changeNote: "Launch",
      },
    });
    const { terms } = body as { terms: Record<string, unknown> };
    for (const money of [
      "fixedAmountMinor",
      "currency",
      "currencyExponent",
      "rateBps",
      "validityDays",
    ])
      expect(terms).not.toHaveProperty(money);
    await waitFor(() => expect(text()).toContain("Reward saved."));
  });

  it("creates a unit from the picker without submitting the rule", async () => {
    core[`POST ${unitsPath}`] = () => {
      const seat = unit("seat", "Seat", "Seat");
      units = [...units, seat];
      return seat;
    };
    const form = await newRule();
    // A complete rule, so a submit that leaks from the dialog would send it.
    enter(field("customUnit", form), "storage_mb");
    enter(field("changeNote", form), "Launch");
    enter(field("customUnit", form), "__create__");
    await waitFor(() => expect(text()).toContain("Add a custom unit"));
    const unitName = find<HTMLInputElement>("#unit-name");
    enter(unitName, "Seat");
    submit(unitName);
    await waitFor(() =>
      expect(bodies(`POST ${unitsPath}`)).toEqual([
        { key: "seat", name: "Seat" },
      ]),
    );
    await waitFor(() =>
      expect(field<HTMLSelectElement>("customUnit", form).value).toBe("seat"),
    );
    expect(selected(field("customUnit", form))).toBe("Seat");
    expect(text()).toContain("Seat added");
    expect(document.body.querySelector("#unit-name")).toBeNull();
    // The dialog's submit does not reach the rule's form.
    expect(calls(`POST ${rulesPath}`)).toHaveLength(0);
  });

  it("shows a saved rule with the name of its unit and its cap", async () => {
    core[`GET ${projectPath}/programs/program-a/benefit-rules`] = () => [
      customRule,
    ];
    await open("/ws_a/prj_acme/programs/program-a?tab=rules");
    await waitFor(() =>
      expect(field<HTMLSelectElement>("customUnit").value).toBe("storage_mb"),
    );
    expect(field<HTMLSelectElement>("kind").value).toBe("custom");
    expect(field("quantity").value).toBe("500");
    expect(field<HTMLSelectElement>("validity").value).toBe("forever");
    expect(field<HTMLSelectElement>("limit").value).toBe("capped");
    expect(field("maxRewards").value).toBe("32");
    expect(text()).toContain("500 MB of storage");
    // The saved unit can be renamed in place.
    expect(find('button[aria-label="Edit unit"]')).toBeTruthy();
    click(buttonWith("Version history"));
    await waitFor(() =>
      expect(text()).toContain(
        "When a referred customer makes a purchase, the referrer earns 500 MB of storage, once per referred customer, up to 32 times.",
      ),
    );
  });
});

describe("Custom rewards on the Rewards page", () => {
  it("shows the quantity and delivery, and an owner marks it granted", async () => {
    core[`POST ${projectPath}/rewards/reward-c/fulfillment`] = () => ({
      ...customReward,
      fulfillmentStatus: "fulfilled",
      fulfillment: statement,
    });
    await open("/ws_a/prj_acme/rewards");
    await waitFor(() => expect(text()).toContain("500 MB of storage"));
    expect(cell("500 MB of storage", "Delivery")).toBe(
      "Not granted yetThrough your product",
    );
    // The operator pays cash and records it.
    expect(cell("$25.00", "Delivery")).toBe("Not paid yetBy hand");
    click(find("button[aria-label='Expand row']", undefined, row("MB of")));
    await waitFor(() => expect(button("Mark granted")).toBeTruthy());
    await waitFor(() => expect(text()).toContain("Fixed 500 MB of storage"));
    click(button("Mark granted"));
    await waitFor(() =>
      expect(calls(`POST ${projectPath}/rewards/reward-c/fulfillment`)).toEqual(
        [expect.anything()],
      ),
    );
    await waitFor(() => expect(text()).toContain("Marked as granted."));
  });

  it("marks a reward to take back as taken back", async () => {
    core[`GET ${projectPath}/rewards`] = () => [
      {
        ...customReward,
        fulfillmentStatus: "revocation_pending",
        fulfillment: statement,
      },
    ];
    core[`POST ${projectPath}/rewards/reward-c/revocation`] = () => ({
      ...customReward,
      fulfillmentStatus: "revoked",
      fulfillment: statement,
      revocation: statement,
    });
    await open("/ws_a/prj_acme/rewards");
    await waitFor(() =>
      expect(cell("500 MB of storage", "Delivery")).toBe(
        "Take backThrough your product",
      ),
    );
    click(find("button[aria-label='Expand row']"));
    await waitFor(() => expect(button("Mark taken back")).toBeTruthy());
    expect(() => button("Mark granted")).toThrow();
    click(button("Mark taken back"));
    await waitFor(() =>
      expect(calls(`POST ${projectPath}/rewards/reward-c/revocation`)).toEqual([
        expect.anything(),
      ]),
    );
    await waitFor(() => expect(text()).toContain("Marked as taken back."));
  });

  it("does not offer a member to mark a reward granted", async () => {
    member.role = "member";
    await open("/ws_a/prj_acme/rewards");
    await waitFor(() =>
      expect(cell("500 MB of storage", "Delivery")).toBe(
        "Not granted yetThrough your product",
      ),
    );
    click(find("button[aria-label='Expand row']", undefined, row("MB of")));
    await waitFor(() => expect(text()).toContain("Fixed 500 MB of storage"));
    expect(() => button("Mark granted")).toThrow();
  });

  it("filters the rewards by the status of their delivery", async () => {
    core[`GET ${projectPath}/rewards`] = () => [
      cashReward,
      {
        ...customReward,
        fulfillmentStatus: "fulfilled",
        fulfillment: statement,
        delivery: { ...customReward.delivery, status: "fulfilled" },
      },
    ];
    await open("/ws_a/prj_acme/rewards?delivery=pending");
    // The cash reward waits for its payment; the granted reward is not pending.
    await waitFor(() => expect(row("$25.00")).toBeTruthy());
    expect(() => row("500 MB of storage")).toThrow();
    // The filter's menu loads after the page.
    await waitFor(() =>
      expect(find('[aria-label="Delivery"]').textContent).toContain("Waiting"),
    );
  });
});
