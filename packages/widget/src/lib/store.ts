import { createStore } from "zustand/vanilla";
import type {
  WidgetOffer,
  WidgetReferral,
  WidgetReward,
  WidgetRewardsSummary,
} from "@refref/api-contracts/v1";
import type { WidgetTab } from "@refref/ui/components/referral-widget/referral-widget-panel";
import type { WidgetRewardsState } from "@refref/ui/components/referral-widget/referral-widget-rewards";
import type { WidgetInApp } from "@refref/ui/lib/widget-app";
import {
  defaultWidgetConfig,
  mergeWidgetConfig,
  type WidgetBrand,
  type WidgetStore,
} from "@refref/types";

/** The brand before init: no logo, and the default color. */
export const emptyBrand: WidgetBrand = {
  name: "",
  logoUrl: null,
  logoDarkUrl: null,
  iconUrl: null,
  color: null,
};

/** The referrals and Rewards of the Rewards tab, page by page. */
export interface WidgetActivity {
  state: "idle" | WidgetRewardsState;
  summary: WidgetRewardsSummary | null;
  referrals: WidgetReferral[];
  referralsCursor: string | null;
  rewards: WidgetReward[];
  rewardsCursor: string | null;
  /** When the first pages loaded, in ms since the epoch. */
  loadedAt: number;
}

export const emptyActivity: WidgetActivity = {
  state: "idle",
  summary: null,
  referrals: [],
  referralsCursor: null,
  rewards: [],
  rewardsCursor: null,
  loadedAt: 0,
};

export interface WidgetState extends WidgetStore {
  /** Counts the `init` calls; the Widget drops a response of an earlier one. */
  session: number;
  /** The API base URL of the last `init`. */
  apiUrl: string | undefined;
  /** `init({ demo: true })` shows example data and makes no network call. */
  demo: boolean;
  /** Gets a new Widget JWT after the API refuses an expired one. */
  getToken: (() => Promise<string>) | undefined;
  /**
   * Shows "Powered by RefRef". Only the init response sets it, from the
   * Program's settings, so a host page cannot hide it.
   */
  showBranding: boolean;
  /**
   * `init({ mount })`: the element or selector of an inline Widget, which
   * has no launcher.
   */
  mount: string | HTMLElement | undefined;
  /** The Project's brand, from init. */
  brand: WidgetBrand;
  /** The offer of the Program: the default texts and "How it works". */
  offer: WidgetOffer | null;
  /**
   * The participant has no open enrollment: the Widget shows only the
   * Rewards tab of the Program.
   */
  rewardsOnly: boolean;
  /** The referrals and Rewards of the Rewards tab. */
  activity: WidgetActivity;
  /** The newest Reward of the participant that is not voided. */
  latestRewardAt: string | null;
  /** The newest Reward that the participant saw on this browser. */
  seenRewardAt: string | null;
  /** The open tab of the panel. */
  tab: WidgetTab;
  /** The page element with `data-refref-open` that opened the Widget. */
  anchor: Element | null;
  /**
   * The app page of a WebView sets it: links navigate the page, the share
   * sheet can use the app's bridge, and a session that ended asks to open
   * the screen again.
   */
  app: WidgetInApp | undefined;
  /**
   * A press on an opener: the launcher (`null`) or a page trigger. The
   * opener of the open panel closes it; another one opens it at itself.
   */
  toggleFrom: (opener: Element | null) => void;
}

export const widgetStore = createStore<WidgetState>((set) => ({
  session: 0,
  initialized: false,
  token: undefined,
  projectId: undefined,
  apiUrl: undefined,
  demo: false,
  getToken: undefined,
  isOpen: false,
  config: defaultWidgetConfig,
  participantId: "",
  status: "not_enrolled",
  referralLinks: {},
  showBranding: true,
  mount: undefined,
  brand: emptyBrand,
  offer: null,
  rewardsOnly: false,
  activity: emptyActivity,
  latestRewardAt: null,
  seenRewardAt: null,
  tab: "share",
  anchor: null,
  app: undefined,
  setIsOpen: (isOpen) => set({ isOpen }),
  setToken: (token) => set({ token }),
  setConfig: (newConfig) =>
    set((state) => ({
      config: mergeWidgetConfig(state.config, newConfig),
    })),
  toggle: () => set((state) => ({ isOpen: !state.isOpen })),
  toggleFrom: (opener) =>
    set((state) =>
      state.isOpen && state.anchor === opener
        ? { isOpen: false }
        : { isOpen: true, anchor: opener },
    ),
  setReferralLinks: (links) => set({ referralLinks: links }),
}));

/**
 * The Widget shows a panel: a participant who can share sees both tabs,
 * and one whose enrollment ended sees only its Rewards.
 */
export const widgetShown = (
  state: Pick<WidgetState, "status" | "config" | "rewardsOnly">,
) =>
  (state.status === "enrolled" &&
    Boolean(state.config.referralLink || state.config.referralCode)) ||
  state.rewardsOnly;
