import type { WidgetConfigPatch, WidgetConfigType } from "./widget-config";

export * from "./program-config";
export * from "./http-url";
export * from "./widget-config";
export * from "./referral-values";
export * from "./auth-config";
export * from "./auth-callback";
export * from "./api-key-access";
export * from "./project-profile";
export * from "./mobile-app";
export * from "./color-contrast";
export * from "./links";

export interface WidgetStore {
  initialized: boolean;
  token: string | null | undefined;
  projectId: string | null | undefined;
  isOpen: boolean;
  config: WidgetConfigType;
  participantId: string;
  status: "enrolled" | "not_enrolled";
  referralLinks: Record<string, string>;
  setIsOpen: (isOpen: boolean) => void;
  setToken: (token: string | null | undefined) => void;
  setConfig: (config: WidgetConfigPatch) => void;
  toggle: () => void;
  setReferralLinks: (links: Record<string, string>) => void;
}
export * from "./program-templates";
