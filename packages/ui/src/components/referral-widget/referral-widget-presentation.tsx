import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Popover } from "@base-ui/react/popover";
import type { WidgetOffer } from "@refref/api-contracts/v1";
import type { WidgetBrand, WidgetConfigType } from "@refref/types";
import { ReferralWidgetLauncher } from "@refref/ui/components/referral-widget/referral-widget-launcher";
import {
  ReferralWidgetPanel,
  type WidgetTab,
} from "@refref/ui/components/referral-widget/referral-widget-panel";
import { offerTriggerText } from "@refref/ui/lib/offer";
import { cn } from "@refref/ui/lib/utils";
import type { WidgetInApp } from "@refref/ui/lib/widget-app";

// One query for every render; created on first use, in the browser.
let phoneQuery: MediaQueryList | undefined;
const phone = () => (phoneQuery ??= window.matchMedia("(max-width: 639px)"));
function watchPhone(onChange: () => void) {
  phone().addEventListener("change", onChange);
  return () => phone().removeEventListener("change", onChange);
}
const isPhone = () => phone().matches;

/** Below 640px the Widget is a bottom sheet. */
function useIsPhone() {
  return useSyncExternalStore(watchPhone, isPhone, () => false);
}

export interface ReferralWidgetPresentationProps {
  config: WidgetConfigType;
  /** The Project's brand. */
  brand: WidgetBrand;
  /** The panel is dark: it shows the dark logo. */
  dark: boolean;
  /** `floating` draws the launcher; `inline` renders a card in the page. */
  mode: "floating" | "inline";
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  /** The launcher was pressed: it opens the panel at the launcher. */
  onLauncherClick: () => void;
  /**
   * The page element that opened the Widget (`data-refref-open`). Without
   * one the panel opens at the launcher, or as a dialog without a launcher.
   */
  anchor?: Element | null;
  /** Where the popover and dialog render: inside the shadow root. */
  container: HTMLElement | null;
  /** Shows "Powered by RefRef"; Widget init decides. */
  showBranding: boolean;
  /** The offer of the Program, for the default texts and the steps. */
  offer?: WidgetOffer | null;
  /** The Rewards tab. */
  rewards?: ReactNode;
  /** A Reward that the participant has not seen: the launcher's dot. */
  newReward?: boolean;
  tab?: WidgetTab;
  onTabChange?: (tab: WidgetTab) => void;
  /**
   * The app page of a WebView: the inline card fills the
   * screen, links navigate the page, and the share sheet shows at every
   * width.
   */
  app?: WidgetInApp;
}

// The panel pins its header and badge and scrolls its body; the surface
// only clips it to the container's height.
const surface =
  "bg-background text-foreground border-border flex flex-col overflow-hidden border outline-none";
const motion =
  "transition-[opacity,scale,translate] duration-150 ease-out data-[starting-style]:opacity-0 data-[ending-style]:opacity-0 motion-reduce:transition-none";

/**
 * The Widget in each embed mode: a floating launcher with a
 * popover, a popover at a custom trigger, a centered dialog, a bottom sheet
 * on phones, or an inline card.
 */
export function ReferralWidgetPresentation({
  config,
  brand,
  dark,
  mode,
  isOpen,
  onOpenChange,
  onLauncherClick,
  anchor = null,
  container,
  showBranding,
  offer,
  rewards,
  newReward = false,
  tab,
  onTabChange,
  app,
}: ReferralWidgetPresentationProps) {
  const phone = useIsPhone();
  const titleId = useId();
  // Focus moves into the panel on open, also when no trigger of its own
  // opened it.
  const [popup, setPopup] = useState<HTMLDivElement | null>(null);
  const [launcherElement, setLauncherElement] =
    useState<HTMLButtonElement | null>(null);
  // The sheet and the dialog take the focus themselves, so no ring shows
  // on their first button.
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isOpen) popup?.focus({ preventScroll: true });
  }, [isOpen, popup]);

  const panel = (onClose?: () => void) => (
    <ReferralWidgetPanel
      config={config}
      brand={brand}
      dark={dark}
      showBranding={showBranding}
      offer={offer}
      rewards={rewards}
      rewardsDot={newReward}
      tab={tab}
      onTabChange={onTabChange}
      onClose={onClose}
      phone={phone}
      app={app}
      titleId={titleId}
    />
  );

  // In the app page the card is the screen: its body scrolls, and the
  // header and the badge stay in place.
  if (mode === "inline")
    return (
      <section
        aria-labelledby={titleId}
        className={cn(
          surface,
          "w-full",
          app ? "h-dvh border-0" : "rounded-(--radius)",
        )}
      >
        {panel()}
      </section>
    );

  const launcher = config.launcher;
  const target = anchor ?? launcherElement;
  // At a page trigger it opens below; at the launcher, away from its edge.
  const left = launcher.position.endsWith("left");
  const [side, align] = anchor
    ? (["bottom", "center"] as const)
    : launcher.position.startsWith("edge")
      ? ([left ? "right" : "left", "center"] as const)
      : (["top", left ? "start" : "end"] as const);
  // Escape and the close button return focus to what opened the Widget;
  // a press outside leaves it where the user pressed.
  const close = () => {
    // Before the panel unmounts, which would drop focus to the page.
    if (target instanceof HTMLElement) target.focus({ preventScroll: true });
    onOpenChange(false);
  };

  return (
    <>
      <ReferralWidgetLauncher
        ref={setLauncherElement}
        launcher={launcher}
        open={isOpen}
        phone={phone}
        onClick={onLauncherClick}
        offerText={
          rewards && !(config.referralLink || config.referralCode)
            ? "Your rewards"
            : offer && offerTriggerText(offer)
        }
        dot={newReward}
      />
      {phone || !target ? (
        <Dialog.Root
          open={isOpen}
          onOpenChange={(open, details) => {
            if (!open && details.reason === "escape-key") close();
            else onOpenChange(open);
          }}
        >
          <Dialog.Portal container={container}>
            <Dialog.Backdrop
              className={cn("fixed inset-0 z-[2147483001] bg-black/40", motion)}
            />
            <Dialog.Popup
              ref={dialogRef}
              tabIndex={-1}
              initialFocus={dialogRef}
              aria-labelledby={titleId}
              className={cn(
                surface,
                motion,
                "fixed z-[2147483002] shadow-2xl",
                phone
                  ? "inset-x-0 bottom-0 max-h-[85dvh] rounded-t-(--radius) border-x-0 border-b-0 pb-[env(safe-area-inset-bottom)] data-[starting-style]:translate-y-8"
                  : "top-1/2 left-1/2 max-h-[min(560px,calc(100dvh-32px))] w-[min(420px,calc(100vw-32px))] -translate-1/2 rounded-(--radius) data-[starting-style]:scale-95",
              )}
            >
              {phone && (
                <div
                  aria-hidden="true"
                  className="bg-border mx-auto mt-2 -mb-1 h-1 w-9 shrink-0 rounded-full"
                />
              )}
              {panel(close)}
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      ) : (
        <Popover.Root
          open={isOpen}
          onOpenChange={(open, details) => {
            // A press on the launcher or trigger toggles it with its own
            // click; the outside press must not close it first.
            if (
              !open &&
              details.reason === "outside-press" &&
              details.event.composedPath().includes(target)
            )
              return;
            if (!open && details.reason === "escape-key") close();
            else onOpenChange(open);
          }}
        >
          <Popover.Portal container={container}>
            <Popover.Positioner
              anchor={target}
              positionMethod="fixed"
              side={side}
              align={align}
              sideOffset={12}
              collisionPadding={12}
              className="z-[2147483002]"
            >
              <Popover.Popup
                ref={setPopup}
                tabIndex={-1}
                aria-labelledby={titleId}
                finalFocus={false}
                className={cn(
                  surface,
                  motion,
                  "max-h-[min(560px,var(--available-height))] w-[min(380px,calc(100vw-24px))] origin-(--transform-origin) rounded-(--radius) shadow-[0_1px_2px_rgb(0_0_0/0.06),0_16px_40px_-8px_rgb(0_0_0/0.28)] data-[starting-style]:scale-95",
                )}
              >
                {panel(close)}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      )}
    </>
  );
}
