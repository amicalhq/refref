import type { WidgetOffer } from "@refref/api-contracts/v1";
import type { WidgetBrand, WidgetConfigType } from "@refref/types";
import { ReferralWidgetLauncher } from "@refref/ui/components/referral-widget/referral-widget-launcher";
import { ReferralWidgetPanel } from "@refref/ui/components/referral-widget/referral-widget-panel";
import { ReferralWidgetRewards } from "@refref/ui/components/referral-widget/referral-widget-rewards";
import { offerHeadline, offerTriggerText } from "@refref/ui/lib/offer";
import {
  widgetThemeStyle,
  type WidgetScheme,
} from "@refref/ui/lib/widget-theme";
import {
  sampleActivity,
  type SampleRewardsState,
} from "@refref/ui/lib/widget-samples";
import { WidgetPreview } from "@refref/ui/components/widget-preview";

/** What the preview shows: the Share tab, or a state of the Rewards tab. */
export type PreviewView = "share" | SampleRewardsState;

export interface ReferralWidgetPreviewProps {
  config: WidgetConfigType;
  /** The Project's brand. */
  brand: WidgetBrand;
  scheme: WidgetScheme;
  showBranding: boolean;
  /**
   * The offer of the Program's rules: the default headline and launcher
   * text, and "How it works".
   */
  offer?: WidgetOffer | null;
  /** The open tab, with sample Rewards; without it, the Share tab only. */
  view?: PreviewView;
  /** A press on a tab of the preview. */
  onView?: (view: PreviewView) => void;
}

/**
 * The production Widget components in a shadow root, with the theme that
 * the Widget applies: what the merchant sees is what ships.
 * With `view`, the panel has its Rewards tab with sample Rewards.
 */
export function ReferralWidgetPreview({
  config,
  brand,
  scheme,
  showBranding,
  offer,
  view,
  onView,
}: ReferralWidgetPreviewProps) {
  const style = widgetThemeStyle(config.theme, scheme, brand.color);
  const sample =
    view && view !== "share"
      ? sampleActivity(view, config.showRefereeNames)
      : sampleActivity("list", config.showRefereeNames);
  return (
    <WidgetPreview style={style}>
      <div className="flex flex-col items-end gap-4">
        <div className="bg-background border-border flex max-h-[560px] w-full max-w-[380px] flex-col overflow-hidden rounded-(--radius) border shadow-[0_1px_2px_rgb(0_0_0/0.06),0_16px_40px_-8px_rgb(0_0_0/0.28)]">
          <ReferralWidgetPanel
            config={config}
            brand={brand}
            dark={scheme === "dark"}
            showBranding={showBranding}
            offer={offer}
            onClose={() => undefined}
            {...(view && {
              tab: view === "share" ? "share" : "rewards",
              onTabChange: (tab) =>
                onView?.(tab === "share" ? "share" : "list"),
              rewardsDot: view === "share",
              rewards: (
                <ReferralWidgetRewards
                  state="ready"
                  {...sample}
                  offerText={offer && offerHeadline(offer)}
                  onShare={() => onView?.("share")}
                />
              ),
            })}
          />
        </div>
        <ReferralWidgetLauncher
          launcher={config.launcher}
          open={false}
          inPlace
          onClick={() => undefined}
          offerText={offer && offerTriggerText(offer)}
          dot={view === "share"}
        />
      </div>
    </WidgetPreview>
  );
}
