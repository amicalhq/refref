import { useEffect, useMemo, useState } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import { ReferralWidgetPresentation } from "@refref/ui/components/referral-widget/referral-widget-presentation";
import { widgetThemeStyle } from "@refref/ui/lib/widget-theme";
import type { WidgetTab } from "@refref/ui/components/referral-widget/referral-widget-panel";
import {
  hasNewReward,
  markRewardsSeen,
  refreshActivity,
} from "../../lib/rewards";
import { useWidgetScheme } from "../../lib/scheme";
import { widgetShown, widgetStore } from "../../lib/store";
import { WidgetRewards } from "./rewards";

const pressLauncher = () => widgetStore.getState().toggleFrom(null);

const selectTab = (tab: WidgetTab) => widgetStore.setState({ tab });

export function Widget() {
  const {
    isOpen,
    setIsOpen,
    config,
    brand,
    showBranding,
    anchor,
    mount,
    offer,
    rewardsOnly,
    tab,
    newReward,
    shown,
    app,
  } = useStore(
    widgetStore,
    useShallow((state) => ({
      isOpen: state.isOpen,
      setIsOpen: state.setIsOpen,
      config: state.config,
      brand: state.brand,
      showBranding: state.showBranding,
      anchor: state.anchor,
      mount: state.mount,
      offer: state.offer,
      rewardsOnly: state.rewardsOnly,
      tab: state.tab,
      newReward: hasNewReward(state),
      shown: widgetShown(state),
      app: state.app,
    })),
  );
  const scheme = useWidgetScheme(config.theme.mode);
  const style = useMemo(
    () => widgetThemeStyle(config.theme, scheme, brand.color),
    [config.theme, scheme, brand.color],
  );
  // An open Rewards tab refreshes old pages and shows the newest Reward,
  // so the dot clears. An inline card is always open.
  const rewardsOpen =
    (isOpen || Boolean(mount)) && (rewardsOnly || tab === "rewards");
  useEffect(() => {
    if (rewardsOpen) refreshActivity();
  }, [rewardsOpen]);
  useEffect(() => {
    if (rewardsOpen && newReward) markRewardsSeen();
  }, [rewardsOpen, newReward]);
  // Popovers, dialogs, and menus render here, inside the themed root.
  const [container, setContainer] = useState<HTMLDivElement | null>(null);

  if (!shown) return null;

  return (
    <div style={style}>
      <ReferralWidgetPresentation
        mode={mount ? "inline" : "floating"}
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        onLauncherClick={pressLauncher}
        anchor={anchor}
        config={config}
        brand={brand}
        dark={scheme === "dark"}
        container={container}
        showBranding={showBranding}
        offer={offer}
        rewards={<WidgetRewards />}
        newReward={newReward}
        tab={rewardsOnly ? "rewards" : tab}
        onTabChange={selectTab}
        app={app}
      />
      <div ref={setContainer} />
    </div>
  );
}
