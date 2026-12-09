import { widgetInitResponseSchema } from "@refref/api-contracts/v1";
import {
  defaultWidgetConfig,
  mergeWidgetConfig,
  type WidgetConfigPatch,
  type WidgetConfigType,
} from "@refref/types";
import { emptyActivity, emptyBrand, widgetStore } from "@/lib/store";
import { apiErrorOf } from "./api-error";
import { sampleOffer } from "@refref/ui/lib/widget-samples";
import { demoActivity, loadActivity, readSeenRewardAt } from "./rewards";
import { SessionEnded, sendWithToken } from "./request";

/** The sharing link of demo mode. */
const demoReferralLink = "https://example.com/r/demo";

interface InitParams {
  /**
   * The Widget JWT of the Project backend. It names the referral Program,
   * which gives the Project, and the participant.
   */
  token: string;
  /**
   * Gets a new Widget JWT from the Project backend. When the API refuses an
   * expired token, the Widget calls it and sends the request once more.
   */
  getToken?: () => Promise<string>;
  demo?: boolean;
  apiUrl?: string;
  /**
   * Renders the Widget inline in this element (or the first element that
   * the selector matches), with no launcher.
   */
  mount?: string | HTMLElement;
}

export interface RefRef {
  init: (params: InitParams) => Promise<void>;
  open: () => void;
  close: () => void;
  toggle: () => void;
  isOpen: boolean;
  setConfig: (config: WidgetConfigPatch) => void;
  getConfig: () => WidgetConfigType;
}

// Define the store state type
class RefRefImpl implements RefRef {
  private static instance?: RefRefImpl;
  private store: typeof widgetStore;

  private constructor() {
    // Get the raw store API without the React hooks
    this.store = widgetStore;
  }

  static getInstance(): RefRefImpl {
    return (RefRefImpl.instance ??= new RefRefImpl());
  }

  async init({ token, getToken, apiUrl, demo, mount }: InitParams) {
    const session = this.store.getState().session + 1;
    this.store.setState({
      session,
      token,
      projectId: undefined,
      getToken,
      initialized: false,
      participantId: "",
      status: "not_enrolled",
      referralLinks: {},
      demo: false,
      offer: null,
      rewardsOnly: false,
      activity: emptyActivity,
      latestRewardAt: null,
      seenRewardAt: null,
      tab: "share",
      mount,
    });
    // Demo mode shows example data and makes no network call.
    if (demo) {
      this.store.setState({
        initialized: true,
        apiUrl: undefined,
        demo: true,
        participantId: "demo",
        status: "enrolled",
        referralLinks: { demo: demoReferralLink },
        config: { ...defaultWidgetConfig, referralLink: demoReferralLink },
        brand: { ...emptyBrand, name: "Demo" },
        offer: sampleOffer,
        activity: demoActivity,
        latestRewardAt: demoActivity.summary?.latestRewardAt ?? null,
      });
      return;
    }
    try {
      // Use provided apiUrl or fall back to build-time configured URL
      const baseUrl = apiUrl ?? import.meta.env.VITE_REFREF_API_ENDPOINT!;
      // Init has no body: the token names the Program and the participant.
      const response = await sendWithToken(session, token, (bearer) =>
        fetch(`${baseUrl}/v1/widget/init`, {
          method: "POST",
          headers: { Authorization: `Bearer ${bearer}` },
        }),
      );

      if (!response.ok) {
        // The Widget shows only the message of the API error envelope.
        const message =
          (await apiErrorOf(response))?.message ??
          "Failed to initialize widget";
        throw response.status === 401
          ? new SessionEnded(message)
          : new Error(message);
      }

      const data = widgetInitResponseSchema.parse(await response.json());
      // A later init replaced this one.
      if (this.store.getState().session !== session) return;

      // Without an open enrollment, the history of the Program gives the
      // Rewards tab only.
      const shown = data.status === "enrolled" ? data : data.history;
      this.store.setState({
        initialized: true,
        projectId: data.projectId,
        participantId: data.participantId,
        status: data.status,
        apiUrl: baseUrl,
        showBranding: shown?.showBranding ?? true,
        referralLinks: Object.fromEntries(
          data.referralLinks.flatMap((link) =>
            link.url ? [[link.refCodeId, link.url]] : [],
          ),
        ),
        config: shown?.widgetConfig ?? defaultWidgetConfig,
        brand: shown?.brand ?? emptyBrand,
        offer: data.status === "enrolled" ? data.offer : null,
        rewardsOnly: data.status !== "enrolled" && shown !== null,
        latestRewardAt: shown?.latestRewardAt ?? null,
        seenRewardAt: shown
          ? readSeenRewardAt(
              data.projectId,
              data.participantId,
              shown.latestRewardAt,
            )
          : null,
      });
      // The first pages of the Rewards tab load now, while the token is
      // fresh; the Widget shows them only for a Program.
      if (shown) await loadActivity();
    } catch (error) {
      console.error("Failed to initialize RefRef widget:", error);
      throw error;
    }
  }

  open() {
    this.store.setState({ isOpen: true, anchor: null });
  }

  close() {
    this.store.setState({ isOpen: false });
  }

  toggle() {
    this.store.setState((state) => ({ isOpen: !state.isOpen }));
  }

  get isOpen() {
    return this.store.getState().isOpen;
  }

  setConfig(config: WidgetConfigPatch) {
    this.store.setState((state) => ({
      config: mergeWidgetConfig(state.config, config),
    }));
  }

  getConfig(): WidgetConfigType {
    return this.store.getState().config;
  }
}

// Initialize RefRef on window
// Hybrid proxy pattern: supports both .push and method calls forever

type RefRefCommand = [keyof RefRef, ...unknown[]];

/** A command array before the script loads, then the proxy created below. */
type RefRefGlobal =
  RefRefCommand[] | (RefRef & { push: (command: RefRefCommand) => void });

declare global {
  interface Window {
    RefRef: RefRefGlobal;
  }
}

function callRefRef(api: RefRef, method: keyof RefRef, args: unknown[]) {
  const fn = api[method];
  if (typeof fn === "function") {
    return (fn as (...args: unknown[]) => unknown).apply(api, args);
  }
}

/** Runs a queued or pushed command. `init` logs its own failure. */
function runCommand(api: RefRef, [method, ...args]: RefRefCommand) {
  const result = callRefRef(api, method, args);
  if (result instanceof Promise) result.catch(() => undefined);
}

// Store the real API instance and command queue
let refRefApi: RefRef | null = null;
const commandQueue: RefRefCommand[] = Array.isArray(window.RefRef)
  ? window.RefRef
  : [];

// Proxy handler to support both .push and method calls
const handler: ProxyHandler<object> = {
  get(_target, prop) {
    if (prop === "push") {
      return (cmd: RefRefCommand) => {
        if (refRefApi) {
          runCommand(refRefApi, cmd);
        } else {
          commandQueue.push(cmd);
        }
      };
    }
    // isOpen is state, not a command, so read it at once
    if (prop === "isOpen") return widgetStore.getState().isOpen;
    const method = prop as keyof RefRef;
    // If API is ready, call the method; other properties do not exist
    if (refRefApi) {
      const api = refRefApi;
      return typeof api[method] === "function"
        ? (...args: unknown[]) => callRefRef(api, method, args)
        : undefined;
    }
    // Otherwise, a function that runs the command if the API is ready when
    // it is called, or else queues it. `RefRef.init({ token: await … })`
    // reads `init` before the await, while the page loads, and calls it
    // after the queue ran.
    return (...args: unknown[]) => {
      if (refRefApi) return callRefRef(refRefApi, method, args);
      commandQueue.push([method, ...args]);
    };
  },
  // Support property access for isOpen/getConfig
  getOwnPropertyDescriptor(_target, prop) {
    if (refRefApi && (prop === "isOpen" || prop === "getConfig")) {
      return {
        configurable: true,
        enumerable: true,
        value: refRefApi[prop],
      };
    }
    return undefined;
  },
};

window.RefRef = new Proxy({}, handler) as RefRefGlobal;

export const initRefRef = () => {
  const refRef = RefRefImpl.getInstance();
  refRefApi = refRef;
  // Process any queued commands
  while (commandQueue.length > 0) {
    runCommand(refRef, commandQueue.shift()!);
  }
  return refRef;
};
