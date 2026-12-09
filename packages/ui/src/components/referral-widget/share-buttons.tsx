import { Ellipsis, Share } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { IconType } from "react-icons";
import {
  FaCommentSms,
  FaEnvelope,
  FaFacebookF,
  FaFacebookMessenger,
  FaLinkedinIn,
  FaRedditAlien,
  FaTelegram,
  FaThreads,
  FaWhatsapp,
  FaXTwitter,
} from "react-icons/fa6";
import type { WidgetConfigType, widgetSharePlatforms } from "@refref/types";
import { cn } from "@refref/ui/lib/utils";
import type { WidgetInApp } from "@refref/ui/lib/widget-app";

export type SharePlatform = (typeof widgetSharePlatforms)[number];

interface ShareText {
  link: string;
  message: string;
  productName: string;
}

interface PlatformSpec {
  Icon: IconType;
  name: string;
  color: string;
  /** Shares only a link: a Program that shares a code hides it. */
  linkOnly?: boolean;
  /** Opens an app link that only phones handle. */
  phoneOnly?: boolean;
  url: (text: ShareText) => string;
}

const enc = encodeURIComponent;
const withLink = ({ message, link }: ShareText) =>
  link ? `${message} ${link}` : message;

/** The share targets of the Widget. */
export const sharePlatforms: Record<SharePlatform, PlatformSpec> = {
  email: {
    Icon: FaEnvelope,
    name: "Email",
    color: "#52525b",
    url: (text) =>
      `mailto:?subject=${enc(`Join me on ${text.productName}`)}&body=${enc(withLink(text))}`,
  },
  whatsapp: {
    Icon: FaWhatsapp,
    name: "WhatsApp",
    color: "#25D366",
    url: (text) => `https://wa.me/?text=${enc(withLink(text))}`,
  },
  x: {
    Icon: FaXTwitter,
    name: "X",
    color: "#000000",
    url: ({ message, link }) =>
      `https://x.com/intent/post?text=${enc(message)}${link ? `&url=${enc(link)}` : ""}`,
  },
  linkedin: {
    Icon: FaLinkedinIn,
    name: "LinkedIn",
    color: "#0A66C2",
    linkOnly: true,
    url: ({ link }) =>
      `https://www.linkedin.com/sharing/share-offsite/?url=${enc(link)}`,
  },
  facebook: {
    Icon: FaFacebookF,
    name: "Facebook",
    color: "#1877F2",
    linkOnly: true,
    url: ({ link }) =>
      `https://www.facebook.com/sharer/sharer.php?u=${enc(link)}`,
  },
  telegram: {
    Icon: FaTelegram,
    name: "Telegram",
    color: "#26A5E4",
    linkOnly: true,
    url: ({ link, message }) =>
      `https://t.me/share/url?url=${enc(link)}&text=${enc(message)}`,
  },
  messenger: {
    Icon: FaFacebookMessenger,
    name: "Messenger",
    color: "#0084FF",
    linkOnly: true,
    phoneOnly: true,
    url: ({ link }) => `fb-messenger://share/?link=${enc(link)}`,
  },
  sms: {
    Icon: FaCommentSms,
    name: "SMS",
    color: "#34C759",
    phoneOnly: true,
    url: (text) => `sms:?&body=${enc(withLink(text))}`,
  },
  reddit: {
    Icon: FaRedditAlien,
    name: "Reddit",
    color: "#FF4500",
    linkOnly: true,
    url: ({ link, message }) =>
      `https://www.reddit.com/submit?url=${enc(link)}&title=${enc(message)}`,
  },
  threads: {
    Icon: FaThreads,
    name: "Threads",
    color: "#000000",
    url: (text) =>
      `https://www.threads.net/intent/post?text=${enc(withLink(text))}`,
  },
};

/** At most this many buttons in the row; "More" shows the rest. */
const rowSize = 6;

/** A hint above a control on hover and keyboard focus; the label stays on the control. */
export function HintTip({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="bg-foreground text-background pointer-events-none absolute bottom-[calc(100%+6px)] left-1/2 z-10 -translate-x-1/2 rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none"
    >
      {children}
    </span>
  );
}

const buttonClass =
  "group relative inline-flex size-10 shrink-0 items-center justify-center rounded-[min(var(--radius),12px)] outline-none transition-[background-color,filter] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background pointer-coarse:size-11";

interface ShareButtonsProps {
  config: Pick<WidgetConfigType, "share" | "shareMessage">;
  /** The Project's brand name, for `{productName}` and the email subject. */
  productName: string;
  /** The link to share, or "" when the Program shares a code. */
  link: string;
  /** The code that the message carries when there is no link. */
  code?: string;
  /** Shows the phone-only targets and the native share sheet. */
  phone: boolean;
  /**
   * The app page of a WebView: the targets navigate the page, and the share
   * sheet shows at every width.
   */
  app?: WidgetInApp;
}

export function ShareButtons({
  config,
  productName,
  link,
  code,
  phone,
  app,
}: ShareButtonsProps) {
  const [expanded, setExpanded] = useState(false);
  const base = config.shareMessage.replaceAll("{productName}", productName);
  const message =
    !link && code ? `${base} Use my code ${code} when you sign up.` : base;
  const text: ShareText = { link, message, productName };
  const colored = config.share.iconStyle === "color";
  // The share sheet: the Web Share API on a phone, and in the app page at
  // every width; there, without it, the app's own through its bridge.
  const webShare = typeof navigator !== "undefined" && "share" in navigator;
  const share: WidgetInApp["share"] =
    webShare && (phone || app)
      ? (data) => {
          navigator.share(data).catch(() => undefined);
        }
      : app?.share;

  const shown = config.share.platforms.filter((platform) => {
    const spec = sharePlatforms[platform];
    return (link || !spec.linkOnly) && (phone || !spec.phoneOnly);
  });
  // The native share button takes one place in the row, "More" another.
  const room = share ? rowSize - 1 : rowSize;
  const row = shown.length > room ? shown.slice(0, room - 1) : shown;
  const more = shown.slice(row.length);

  // The app page navigates itself; the app opens the target outside.
  const open = (platform: SharePlatform) => {
    const url = sharePlatforms[platform].url(text);
    if (!app && /^https:/.test(url))
      window.open(url, "_blank", "noopener,noreferrer,width=600,height=560");
    else window.location.assign(url);
  };

  if (!shown.length && !share) return null;
  return (
    <ul className="flex flex-wrap justify-center gap-2" aria-label="Share">
      {share && (
        <li>
          <button
            type="button"
            className={cn(
              buttonClass,
              "bg-muted text-foreground hover:bg-accent",
            )}
            aria-label="Share…"
            onClick={() => share({ text: message, ...(link && { url: link }) })}
          >
            <Share className="size-[18px]" aria-hidden="true" />
          </button>
        </li>
      )}
      {(expanded ? shown : row).map((platform) => {
        const { Icon, name, color } = sharePlatforms[platform];
        return (
          <li key={platform}>
            <button
              type="button"
              className={cn(
                buttonClass,
                colored
                  ? "text-white hover:brightness-110"
                  : "border-border text-foreground hover:bg-accent border",
              )}
              style={colored ? { backgroundColor: color } : undefined}
              aria-label={`Share on ${name}`}
              onClick={() => open(platform)}
            >
              <Icon className="size-[18px]" aria-hidden="true" />
              <HintTip>{name}</HintTip>
            </button>
          </li>
        );
      })}
      {more.length > 0 && !expanded && (
        <li>
          <button
            type="button"
            className={cn(
              buttonClass,
              "border-border text-foreground hover:bg-accent border",
            )}
            aria-label={`More ways to share (${more.length})`}
            onClick={() => setExpanded(true)}
          >
            <Ellipsis className="size-[18px]" aria-hidden="true" />
            <HintTip>More</HintTip>
          </button>
        </li>
      )}
    </ul>
  );
}
