import { useStore } from "zustand";
import { ReferralWidgetRewards } from "@refref/ui/components/referral-widget/referral-widget-rewards";
import { offerHeadline } from "@refref/ui/lib/offer";
import { loadActivity, loadMore } from "../../lib/rewards";
import { widgetStore } from "../../lib/store";

const moreReferrals = () => void loadMore("referrals");
const moreRewards = () => void loadMore("rewards");
const retry = () => void loadActivity();
const openShare = () => widgetStore.setState({ tab: "share" });

/** The Rewards tab: the pages that `init` loaded, and "Show more". */
export function WidgetRewards() {
  const activity = useStore(widgetStore, (state) => state.activity);
  const rewardsOnly = useStore(widgetStore, (state) => state.rewardsOnly);
  const offer = useStore(widgetStore, (state) => state.offer);
  const app = useStore(widgetStore, (state) => state.app);
  return (
    <ReferralWidgetRewards
      state={activity.state === "idle" ? "loading" : activity.state}
      summary={activity.summary}
      referrals={activity.referrals}
      rewards={activity.rewards}
      onMoreReferrals={activity.referralsCursor ? moreReferrals : undefined}
      onMoreRewards={activity.rewardsCursor ? moreRewards : undefined}
      onRetry={retry}
      onShare={rewardsOnly ? undefined : openShare}
      offerText={offer && offerHeadline(offer)}
      app={app}
    />
  );
}
