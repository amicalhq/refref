import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { Check, ChevronLeft, CircleHelp, Copy, X } from "lucide-react";
import type { WidgetOffer } from "@refref/api-contracts/v1";
import {
  widgetDefaultTitle,
  type WidgetBrand,
  type WidgetConfigType,
} from "@refref/types";
import {
  HowItWorks,
  hasHowItWorks,
} from "@refref/ui/components/referral-widget/how-it-works";
import {
  HintTip,
  ShareButtons,
} from "@refref/ui/components/referral-widget/share-buttons";
import { offerHeadline, offerSteps } from "@refref/ui/lib/offer";
import { cn } from "@refref/ui/lib/utils";
import { linkTarget, type WidgetInApp } from "@refref/ui/lib/widget-app";

/** The tabs of the panel. */
export type WidgetTab = "share" | "rewards";

export interface ReferralWidgetPanelProps {
  config: WidgetConfigType;
  /** The Project's brand: name, logos, and icon. */
  brand: WidgetBrand;
  /** Picks the logo for a dark panel. */
  dark?: boolean;
  /** Shows "Powered by RefRef"; Widget init decides. */
  showBranding: boolean;
  /**
   * The offer of the Program: it gives the title when the operator set
   * none, and the "How it works" steps.
   */
  offer?: WidgetOffer | null;
  /** The Rewards tab; without it the panel shows only Share. */
  rewards?: ReactNode;
  /** A Reward that the participant has not seen: a dot on the tab. */
  rewardsDot?: boolean;
  /** The open tab, when the caller controls it. */
  tab?: WidgetTab;
  onTabChange?: (tab: WidgetTab) => void;
  /** Shows a close button; an inline panel has none. */
  onClose?: () => void;
  /** A phone: native share and phone-only share targets. */
  phone?: boolean;
  /**
   * The app page of a WebView: links navigate the page, and the share sheet
   * shows at every width.
   */
  app?: WidgetInApp;
  /** The ID of the title, which names the dialog or popover. */
  titleId?: string;
}

/** The badge link. It names only that the visit came from a Widget badge. */
const badgeHref = "https://refref.ai/?utm_source=widget&utm_medium=badge";

/**
 * The brand mark at the top of the panel: the logo for the panel's
 * background, else the icon with the name, else the name.
 */
function BrandMark({ brand, dark }: { brand: WidgetBrand; dark: boolean }) {
  const logo = (dark && brand.logoDarkUrl) || brand.logoUrl;
  if (logo)
    return (
      <img
        src={logo}
        alt={brand.name}
        className="h-6 w-auto max-w-40 object-contain object-left"
      />
    );
  return (
    <div className="flex min-w-0 items-center gap-2">
      {brand.iconUrl && (
        <img
          src={brand.iconUrl}
          alt=""
          className="size-6 rounded-[min(calc(var(--radius)-6px),6px)] object-cover"
        />
      )}
      <span className="truncate text-sm font-semibold">{brand.name}</span>
    </div>
  );
}

const tabClass =
  "text-muted-foreground hover:text-foreground focus-visible:ring-ring data-active:bg-background data-active:text-foreground relative flex-1 rounded-[min(calc(var(--radius)-4px),8px)] px-3 py-1.5 text-sm font-medium outline-none focus-visible:ring-2 data-active:shadow-sm";

const iconButton =
  "text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring grid size-8 shrink-0 place-items-center rounded-full outline-none focus-visible:ring-2";

/** The pulsing green dot of a Reward that the participant has not seen. */
export function NewRewardDot({
  className,
  ring = "ring-background",
}: {
  className?: string;
  /** The ring that sets the dot off its surface. */
  ring?: string;
}) {
  return (
    <span className={cn("relative block size-2", className)}>
      <span className="bg-success absolute inset-0 animate-ping rounded-full opacity-60 motion-reduce:hidden" />
      <span
        className={cn(
          "bg-success relative block size-2 rounded-full ring-2",
          ring,
        )}
      />
    </span>
  );
}

/**
 * Whether the body scrolls above and below its view: the header and the
 * footer show a line only then.
 */
function useScrollEdges() {
  const [body, setBody] = useState<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ top: false, bottom: false });
  useEffect(() => {
    if (!body) return;
    // Same edges keep the same state, so a scroll does not render the panel.
    const measure = () => {
      const top = body.scrollTop > 0;
      const bottom = body.scrollTop + body.clientHeight < body.scrollHeight - 1;
      setEdges((current) =>
        current.top === top && current.bottom === bottom
          ? current
          : { top, bottom },
      );
    };
    measure();
    body.addEventListener("scroll", measure, { passive: true });
    const observer =
      "ResizeObserver" in window ? new ResizeObserver(measure) : null;
    observer?.observe(body);
    if (body.firstElementChild) observer?.observe(body.firstElementChild);
    return () => {
      body.removeEventListener("scroll", measure);
      observer?.disconnect();
    };
  }, [body]);
  return { setBody, edges };
}

/**
 * The content of the Widget in every container. A pinned header (the brand,
 * the help and close buttons, the tabs), a body that scrolls when the
 * container is shorter than it, and a pinned badge. The Share tab has the
 * headline, the link with its copy button, and the share buttons; the
 * Rewards tab has the participant's Rewards; the help button opens "How it
 * works". A participant whose enrollment ended has no link or code: it sees
 * only the Rewards tab.
 */
export function ReferralWidgetPanel({
  config,
  brand,
  dark = false,
  showBranding,
  offer,
  rewards,
  rewardsDot = false,
  tab,
  onTabChange,
  onClose,
  phone = false,
  app,
  titleId,
}: ReferralWidgetPanelProps) {
  const [ownTab, setOwnTab] = useState<WidgetTab>("share");
  const [helpOpen, setHelpOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const fieldId = useId();
  const { setBody, edges } = useScrollEdges();
  useEffect(() => () => clearTimeout(timer.current), []);

  // A Program without a landing page shares the code instead of a link.
  const byCode = !config.referralLink;
  const shared = config.referralLink || config.referralCode || "";
  const copyLabel = byCode ? "Copy code" : "Copy link";
  const canShare = Boolean(shared);
  const rewardsOnly = Boolean(rewards) && !canShare;
  // The operator's title, else the offer, else the built-in title. A
  // participant who cannot share any more sees only its Rewards.
  const title = rewardsOnly
    ? "Your rewards"
    : config.title || (offer && offerHeadline(offer)) || widgetDefaultTitle;
  const help = {
    steps: offer && canShare ? offerSteps(offer, !byCode) : [],
    text: config.helpText,
    termsUrl: config.termsUrl,
  };
  const hasHelp = hasHowItWorks(help);
  const showHelp = helpOpen && hasHelp;
  const tabs = Boolean(rewards) && canShare && !showHelp;
  const openTab = tab ?? ownTab;
  const selectTab = (next: WidgetTab) => {
    setOwnTab(next);
    onTabChange?.(next);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shared);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // A page without clipboard access: the field stays selectable.
    }
  };

  const sharePanel = (
    <div className="flex flex-col gap-(--widget-space)">
      <div className="space-y-1.5">
        <p
          aria-hidden="true"
          className="text-lg leading-snug font-semibold text-balance"
        >
          {title}
        </p>
        {config.subtitle && (
          <p className="text-muted-foreground text-sm leading-relaxed text-pretty">
            {config.subtitle}
          </p>
        )}
      </div>
      <div className="border-input bg-muted/60 focus-within:ring-ring flex h-11 items-center gap-1 rounded-[min(var(--radius),12px)] border pr-1 pl-3 focus-within:ring-2">
        <label htmlFor={fieldId} className="sr-only">
          {byCode ? "Your referral code" : "Your referral link"}
        </label>
        <input
          id={fieldId}
          readOnly
          value={shared}
          onFocus={(event) => event.currentTarget.select()}
          className={`min-w-0 flex-1 truncate bg-transparent text-sm outline-none ${byCode ? "font-mono font-semibold tracking-widest" : ""}`}
        />
        <button
          type="button"
          onClick={() => void copy()}
          aria-label={copyLabel}
          className="group bg-primary text-primary-foreground focus-visible:ring-ring focus-visible:ring-offset-background relative grid size-9 shrink-0 place-items-center rounded-[min(calc(var(--radius)-4px),8px)] outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-offset-2"
        >
          {copied ? (
            <Check className="size-4" aria-hidden="true" />
          ) : (
            <Copy className="size-4" aria-hidden="true" />
          )}
          <HintTip>{copied ? "Copied" : copyLabel}</HintTip>
        </button>
      </div>
      <p aria-live="polite" className="sr-only">
        {copied ? "Copied" : ""}
      </p>

      <ShareButtons
        config={config}
        productName={brand.name}
        link={config.referralLink}
        code={byCode ? config.referralCode : undefined}
        phone={phone}
        app={app}
      />
    </div>
  );

  let body: ReactNode = sharePanel;
  if (showHelp) body = <HowItWorks {...help} app={app} />;
  else if (rewardsOnly) body = rewards;
  else if (tabs)
    body = (
      <>
        <Tabs.Panel value="share" className="outline-none">
          {sharePanel}
        </Tabs.Panel>
        <Tabs.Panel value="rewards" className="outline-none">
          {rewards}
        </Tabs.Panel>
      </>
    );

  const content = (
    <>
      <div
        className={cn(
          "flex shrink-0 flex-col gap-(--widget-space) px-(--widget-space) pt-(--widget-space) pb-3 transition-shadow",
          edges.top && "border-border border-b",
        )}
      >
        <h2 id={titleId} className="sr-only">
          {showHelp ? "How it works" : title}
        </h2>
        <div className="flex min-h-8 items-center gap-1">
          <div className="min-w-0 flex-1">
            {showHelp ? (
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                className="hover:bg-muted focus-visible:ring-ring -ml-1.5 inline-flex items-center gap-1 rounded-md py-1 pr-2 pl-1 text-sm font-semibold outline-none focus-visible:ring-2"
              >
                <ChevronLeft className="size-4" aria-hidden="true" />
                How it works
              </button>
            ) : (
              <BrandMark brand={brand} dark={dark} />
            )}
          </div>
          {!showHelp && hasHelp && (
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label="How it works"
              className={cn(iconButton, "group relative")}
            >
              <CircleHelp className="size-4" aria-hidden="true" />
              <HintTip>How it works</HintTip>
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className={cn(iconButton, "-mr-1")}
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>
        {tabs && (
          <Tabs.List className="bg-muted flex gap-1 rounded-[min(var(--radius),12px)] p-1">
            <Tabs.Tab value="share" className={tabClass}>
              Share
            </Tabs.Tab>
            <Tabs.Tab value="rewards" className={tabClass}>
              <span className="inline-flex items-center gap-1.5">
                Rewards
                {rewardsDot && (
                  <>
                    <NewRewardDot />
                    <span className="sr-only">(new)</span>
                  </>
                )}
              </span>
            </Tabs.Tab>
          </Tabs.List>
        )}
      </div>

      <div
        ref={setBody}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-(--widget-space) pt-1 pb-(--widget-space)"
      >
        <div>{body}</div>
      </div>

      {showBranding && (
        <div
          className={cn(
            "shrink-0 px-(--widget-space) pb-2.5",
            edges.bottom && "border-border border-t pt-2",
          )}
        >
          <a
            href={badgeHref}
            target={linkTarget(app)}
            rel="noreferrer"
            className="text-muted-foreground hover:text-foreground focus-visible:ring-ring mx-auto block w-fit rounded px-1.5 text-xs outline-none focus-visible:ring-2"
          >
            Powered by RefRef
          </a>
        </div>
      )}
    </>
  );

  const frame =
    "text-foreground flex min-h-0 flex-1 flex-col text-left antialiased";
  return tabs ? (
    <Tabs.Root
      value={openTab}
      onValueChange={(value: WidgetTab) => selectTab(value)}
      className={frame}
    >
      {content}
    </Tabs.Root>
  ) : (
    <div className={frame}>{content}</div>
  );
}
