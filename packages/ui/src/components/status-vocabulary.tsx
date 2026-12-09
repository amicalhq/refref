import type {
  StatusShape,
  StatusTone,
} from "@refref/ui/components/status-badge";

/**
 * One status: its label, its tone (the judgement), its shape (the stage),
 * and what it means for the operator.
 */
export interface StatusEntry {
  label: string;
  tone: StatusTone;
  shape: StatusShape;
  description: string;
}

/**
 * Every status of the Console in one place. A page shows a status
 * only through `EntityStatus`, so the same status looks and reads the same
 * everywhere. Add a status here, not on a page.
 */
export const statusVocabulary = {
  referral: {
    clicked: {
      label: "Clicked",
      tone: "muted",
      shape: "planned",
      description: "A visit through a referral link, with no signup yet.",
    },
    signed_up: {
      label: "Signed up",
      tone: "neutral",
      shape: "progress",
      description: "The referred person signed up.",
    },
    purchased: {
      label: "Purchased",
      tone: "success",
      shape: "done",
      description: "The referred person paid at least once.",
    },
    refunded: {
      label: "Refunded",
      tone: "danger",
      shape: "failed",
      description: "Every purchase of the referred person was refunded.",
    },
  },
  reward: {
    earned: {
      label: "Earned",
      tone: "neutral",
      shape: "progress",
      description: "Earned. Its delivery shows if it was paid or granted.",
    },
    voided: {
      label: "Voided",
      tone: "muted",
      shape: "stopped",
      description: "Cancelled by an operator.",
    },
  },
  // A non-cash Reward that the operator's product grants (method `operator`).
  fulfillment: {
    pending: {
      label: "Not granted yet",
      tone: "warning",
      shape: "waiting",
      description:
        "Earned. Your product has not confirmed that it granted the reward.",
    },
    fulfilled: {
      label: "Granted",
      tone: "success",
      shape: "done",
      description: "Your product confirmed that it granted the reward.",
    },
    cancelled: {
      label: "Not needed",
      tone: "muted",
      shape: "stopped",
      description: "Voided before your product granted it.",
    },
    revocation_pending: {
      label: "Take back",
      tone: "danger",
      shape: "waiting",
      description:
        "Voided after your product granted it. Take it back in your product, then mark it revoked.",
    },
    revoked: {
      label: "Taken back",
      tone: "muted",
      shape: "done",
      description: "Voided, and your product took the reward back.",
    },
  },
  // A non-cash Reward that the operator grants by hand and records (`manual`).
  manualGrant: {
    pending: {
      label: "Not granted yet",
      tone: "warning",
      shape: "waiting",
      description: "Earned. Grant it yourself, then mark it granted.",
    },
    fulfilled: {
      label: "Granted",
      tone: "success",
      shape: "done",
      description: "You recorded that you granted it by hand.",
    },
    cancelled: {
      label: "Not needed",
      tone: "muted",
      shape: "stopped",
      description: "Voided before it was granted.",
    },
    revocation_pending: {
      label: "Take back",
      tone: "danger",
      shape: "waiting",
      description:
        "Voided after you granted it. Take it back, then mark it taken back.",
    },
    revoked: {
      label: "Taken back",
      tone: "muted",
      shape: "done",
      description: "Voided, and you recorded that you took it back.",
    },
  },
  // A cash Reward that the operator pays and records by hand (`manual`).
  manualPayment: {
    pending: {
      label: "Not paid yet",
      tone: "warning",
      shape: "waiting",
      description: "Earned. Pay it yourself, then mark it paid.",
    },
    fulfilled: {
      label: "Paid",
      tone: "success",
      shape: "done",
      description: "You recorded that you paid it.",
    },
    cancelled: {
      label: "Not needed",
      tone: "muted",
      shape: "stopped",
      description: "Voided before it was paid.",
    },
  },
  enrollment: {
    active: {
      label: "Active",
      tone: "success",
      shape: "done",
      description: "The participant can earn in this Program.",
    },
    ended: {
      label: "Ended",
      tone: "muted",
      shape: "stopped",
      description: "A past enrollment, kept as history.",
    },
  },
  program: {
    active: {
      label: "Live",
      tone: "success",
      shape: "done",
      description: "Takes new referrals, enrollments, and Rewards.",
    },
    draft: {
      label: "Draft",
      tone: "muted",
      shape: "planned",
      description: "Being set up; not public until it goes live.",
    },
    paused: {
      label: "Paused",
      tone: "warning",
      shape: "paused",
      description: "No new referrals; earlier referrals keep earning.",
    },
    ended: {
      label: "Ended",
      tone: "muted",
      shape: "stopped",
      description: "Ended for good; history and earned Rewards are kept.",
    },
  },
  event: {
    processed: {
      label: "Processed",
      tone: "success",
      shape: "done",
      description: "Accepted and evaluated.",
    },
    pending: {
      label: "Pending",
      tone: "info",
      shape: "waiting",
      description: "In the queue.",
    },
    retrying: {
      label: "Retrying",
      tone: "warning",
      shape: "progress",
      description: "Failed once and will be tried again.",
    },
    failed: {
      label: "Failed",
      tone: "danger",
      shape: "failed",
      description: "Will not be processed without action.",
    },
    ignored: {
      label: "Ignored",
      tone: "muted",
      shape: "stopped",
      description: "Valid, but no rule applies.",
    },
  },
  // The events that the Project's server sends.
  tracking: {
    connected: {
      label: "Connected",
      tone: "success",
      shape: "done",
      description: "Events arrived in the last 24 hours.",
    },
    quiet: {
      label: "Quiet",
      tone: "warning",
      shape: "paused",
      description: "No events in the last 24 hours.",
    },
    not_set_up: {
      label: "Not set up",
      tone: "muted",
      shape: "planned",
      description: "No event was ever received.",
    },
    errors: {
      label: "Errors",
      tone: "danger",
      shape: "failed",
      description: "Recent events failed.",
    },
  },
  // A unit of custom rewards.
  customUnit: {
    active: {
      label: "Active",
      tone: "success",
      shape: "done",
      description: "New reward rules can pick it.",
    },
    archived: {
      label: "Archived",
      tone: "muted",
      shape: "stopped",
      description: "Rules that use it keep it; new rules cannot pick it.",
    },
  },
  // Webhooks of reward events.
  webhookEndpoint: {
    enabled: {
      label: "Enabled",
      tone: "success",
      shape: "done",
      description: "Receives the events it subscribes to.",
    },
    disabled: {
      label: "Disabled",
      tone: "muted",
      shape: "stopped",
      description: "Receives nothing; its deliveries fail at once.",
    },
  },
  webhookDelivery: {
    pending: {
      label: "Pending",
      tone: "info",
      shape: "waiting",
      description: "Waits for its next attempt.",
    },
    succeeded: {
      label: "Delivered",
      tone: "success",
      shape: "done",
      description: "The endpoint answered 2xx.",
    },
    failed: {
      label: "Failed",
      tone: "danger",
      shape: "failed",
      description:
        "No 2xx answer in 72 hours, or the endpoint is disabled. Resend to try again.",
    },
  },
} as const satisfies Record<string, Record<string, StatusEntry>>;

export type StatusKind = keyof typeof statusVocabulary;
export type StatusValue<Kind extends StatusKind> =
  keyof (typeof statusVocabulary)[Kind];
