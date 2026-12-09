import {
  benefitKinds,
  customEventTypePrefix,
  isBuiltInEventType,
  programRoles,
  type BeneficiaryRole,
  type ProgramKind,
} from "@refref/types";
import { Link } from "@tanstack/react-router";
import { useUrlWorkspaceId } from "../../lib/console";
import { Fixed, InlineInput, InlineSelect } from "./inline-controls";
import { exampleLines } from "./template-model";
import { UnitPicker } from "./unit-picker";
import {
  amountInCurrency,
  builtInEventLabels,
  currencies,
  durationPhrase,
  eventLabel,
  eventSubject,
  roleLabels,
  type TermsDraft,
} from "./program-model";

/** The identity of a rule: fixed once the rule exists. */
export interface Identity {
  name: string;
  purpose: "primary" | "bonus";
  eventType: string;
  beneficiaryRole: BeneficiaryRole;
}

/**
 * Keeps a draft valid for a changed identity: a signup pays once and has no
 * order to take a share of, so a percent becomes a fixed amount in
 * `currency`, the Program's; the referred customer takes no cash. A
 * discount keeps its duration.
 */
export function fitDraft(
  draft: TermsDraft,
  identity: Pick<Identity, "eventType" | "beneficiaryRole">,
  currency: string,
): TermsDraft {
  let next = draft;
  if (identity.beneficiaryRole === "referee" && next.benefitKind === "cash")
    next = { ...next, benefitKind: "credit" };
  // After the kind is final: only a discount keeps a duration on a signup.
  if (identity.eventType !== "purchase")
    next = {
      ...next,
      durationMode:
        next.benefitKind === "discount" ? next.durationMode : "once",
      ...(next.unit === "percent" && {
        unit: currency,
        amount: amountInCurrency(next.amount, currency),
      }),
    };
  return next;
}

/**
 * The rule as a sentence. With `onIdentity`, the event and the role are
 * controls too (a new rule); otherwise they are fixed text. The event of
 * either kind of Program can be a custom event. A custom
 * reward picks a unit of the Project of `projectId`.
 */
export function RewardSentence({
  projectId,
  kind,
  identity,
  onIdentity,
  draft,
  onDraft,
  disabled = false,
}: {
  projectId: string;
  kind: ProgramKind;
  identity: Pick<Identity, "eventType" | "beneficiaryRole">;
  onIdentity?: (next: Partial<Identity>) => void;
  draft: TermsDraft;
  onDraft: (draft: TermsDraft) => void;
  disabled?: boolean;
}) {
  const set = (patch: Partial<TermsDraft>) => onDraft({ ...draft, ...patch });
  const purchase = identity.eventType === "purchase";
  const custom = !isBuiltInEventType(identity.eventType);
  const discount = draft.benefitKind === "discount";
  const customReward = draft.benefitKind === "custom";
  const workspaceId = useUrlWorkspaceId();
  const unitOptions = [
    ...(purchase ? [{ value: "percent", label: "% of the order" }] : []),
    ...[...new Set([...currencies, draft.unit])]
      .filter((unit) => unit !== "percent")
      .map((unit) => ({ value: unit, label: unit })),
  ];

  const event = onIdentity ? (
    <>
      <InlineSelect
        aria-label="Event"
        name="eventChoice"
        value={custom ? "custom" : identity.eventType}
        onChange={(e) =>
          onIdentity({
            eventType:
              e.target.value === "custom"
                ? customEventTypePrefix
                : e.target.value,
          })
        }
      >
        {Object.entries(builtInEventLabels).map(([type, label]) => (
          <option key={type} value={type}>
            {label}
          </option>
        ))}
        <option value="custom">sends a custom event</option>
      </InlineSelect>
      {custom && (
        <>
          {" "}
          <InlineInput
            aria-label="Custom event type"
            name="event"
            required
            className="font-mono text-[13px]"
            value={identity.eventType}
            onChange={(e) => onIdentity({ eventType: e.target.value })}
          />
        </>
      )}
    </>
  ) : (
    <Fixed>
      {custom ? (
        <>
          sends{" "}
          <span className="font-mono text-[13px]">{identity.eventType}</span>
        </>
      ) : (
        eventLabel(identity.eventType)
      )}
    </Fixed>
  );

  const who =
    kind === "loyalty" ? (
      "they"
    ) : onIdentity ? (
      <InlineSelect
        aria-label="Who earns"
        name="role"
        value={identity.beneficiaryRole}
        onChange={(e) =>
          onIdentity({
            beneficiaryRole:
              e.target.value === "referee" ? "referee" : "referrer",
          })
        }
      >
        {programRoles.referral.map((role) => (
          <option key={role} value={role}>
            {roleLabels[role]}
          </option>
        ))}
      </InlineSelect>
    ) : (
      <Fixed>{roleLabels[identity.beneficiaryRole]}</Fixed>
    );

  return (
    <>
      <p>
        When {eventSubject[kind]} {event}, {who}{" "}
        {kind === "loyalty" ? "earn" : "earns"}{" "}
        <InlineSelect
          aria-label="Benefit"
          name="kind"
          disabled={disabled}
          value={draft.benefitKind}
          onChange={(e) => {
            const benefitKind =
              benefitKinds.find((value) => value === e.target.value) ??
              "credit";
            // Only a discount lasts months on an event other than a purchase.
            set({
              benefitKind,
              ...(!purchase &&
                benefitKind !== "discount" && { durationMode: "once" }),
            });
          }}
        >
          <option
            value="cash"
            disabled={identity.beneficiaryRole === "referee"}
          >
            {identity.beneficiaryRole === "referee"
              ? "cash (referrer only)"
              : "cash"}
          </option>
          <option value="credit">account credit</option>
          <option value="discount">a discount</option>
          <option value="custom">a custom reward</option>
        </InlineSelect>{" "}
        {customReward ? (
          <>
            of{" "}
            <InlineInput
              aria-label="Quantity"
              name="quantity"
              inputMode="numeric"
              required
              disabled={disabled}
              value={draft.quantity}
              onChange={(e) => set({ quantity: e.target.value })}
            />{" "}
            <UnitPicker
              projectId={projectId}
              value={draft.customUnit}
              onChange={(customUnit) => set({ customUnit })}
              disabled={disabled}
            />{" "}
            that lasts{" "}
            <InlineSelect
              aria-label="Validity"
              name="validity"
              disabled={disabled}
              value={draft.validityDays === null ? "forever" : "days"}
              onChange={(e) =>
                set({ validityDays: e.target.value === "days" ? "365" : null })
              }
            >
              <option value="forever">forever</option>
              <option value="days">for</option>
            </InlineSelect>
            {draft.validityDays !== null && (
              <>
                {" "}
                <InlineInput
                  aria-label="Days"
                  name="validityDays"
                  inputMode="numeric"
                  required
                  disabled={disabled}
                  value={draft.validityDays}
                  onChange={(e) => set({ validityDays: e.target.value })}
                />{" "}
                days
              </>
            )}
          </>
        ) : discount ? (
          <>
            of{" "}
            <InlineInput
              aria-label="Discount percent"
              name="rate"
              inputMode="decimal"
              required
              disabled={disabled}
              value={draft.rate}
              onChange={(e) => set({ rate: e.target.value })}
            />
            % off
          </>
        ) : (
          <>
            worth{" "}
            <InlineInput
              aria-label={draft.unit === "percent" ? "Percent" : "Amount"}
              name={draft.unit === "percent" ? "rate" : "amount"}
              inputMode="decimal"
              required
              disabled={disabled}
              value={draft.unit === "percent" ? draft.rate : draft.amount}
              onChange={(e) =>
                set(
                  draft.unit === "percent"
                    ? { rate: e.target.value }
                    : { amount: e.target.value },
                )
              }
            />
            {draft.unit === "percent" ? "" : " "}
            <InlineSelect
              aria-label="Unit"
              name="unit"
              className={draft.unit === "percent" ? "-ml-1" : undefined}
              disabled={disabled}
              value={draft.unit}
              onChange={(e) => set({ unit: e.target.value })}
            >
              {unitOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </InlineSelect>
          </>
        )}
        ,{" "}
        {purchase || discount ? (
          <>
            <InlineSelect
              aria-label="Duration"
              name="duration"
              disabled={disabled}
              value={draft.durationMode}
              onChange={(e) =>
                set({
                  durationMode:
                    e.target.value === "fixed"
                      ? "fixed"
                      : e.target.value === "lifetime"
                        ? "lifetime"
                        : "once",
                })
              }
            >
              <option value="once">
                {durationPhrase("once", null, kind, discount)}
              </option>
              <option value="fixed">
                {discount ? "for" : "on each purchase for"}
              </option>
              <option value="lifetime">
                {durationPhrase("lifetime", null, kind, discount)}
              </option>
            </InlineSelect>
            {draft.durationMode === "fixed" && (
              <>
                {" "}
                <InlineInput
                  aria-label="Months"
                  name="months"
                  inputMode="numeric"
                  required
                  disabled={disabled}
                  value={draft.months}
                  onChange={(e) => set({ months: e.target.value })}
                />{" "}
                months
              </>
            )}
          </>
        ) : (
          <Fixed>{durationPhrase("once", null, kind)}</Fixed>
        )}
        ,{" "}
        <InlineSelect
          aria-label="Limit"
          name="limit"
          disabled={disabled}
          value={draft.maxRewards === null ? "none" : "capped"}
          onChange={(e) =>
            set({ maxRewards: e.target.value === "capped" ? "10" : null })
          }
        >
          <option value="none">with no limit</option>
          <option value="capped">up to</option>
        </InlineSelect>
        {draft.maxRewards !== null && (
          <>
            {" "}
            <InlineInput
              aria-label="Most rewards per person"
              name="maxRewards"
              inputMode="numeric"
              required
              disabled={disabled}
              value={draft.maxRewards}
              onChange={(e) => set({ maxRewards: e.target.value })}
            />{" "}
            {draft.maxRewards.trim() === "1" ? "time" : "times"}
          </>
        )}
        .
      </p>
      {custom && kind === "referral" && onIdentity && (
        <p className="text-muted-foreground mt-1 text-[12px] leading-snug">
          A custom event pays when the referred customer sends it after their
          referral starts. To let it start a referral too, add it to the
          referral events of the Project.{" "}
          <Link
            to="/$workspaceId/$projectId/settings/general"
            params={{ workspaceId, projectId }}
            // A new tab, so the unsaved rule or setup stays.
            target="_blank"
            className="underline underline-offset-2"
          >
            Manage referral events
          </Link>
        </p>
      )}
      {customReward && (
        <p className="text-muted-foreground mt-1 text-[12px] leading-snug">
          Units are shared by all Programs of this Project. Your product grants
          the reward when RefRef sends it.{" "}
          <Link
            to="/$workspaceId/$projectId/settings/custom-units"
            params={{ workspaceId, projectId }}
            // A new tab, so the unsaved rule or setup stays.
            target="_blank"
            className="underline underline-offset-2"
          >
            Manage units
          </Link>
        </p>
      )}
    </>
  );
}

/**
 * The rule played out on one example under its sentence ("Example: when Ben
 * pays $100, Ana gets $20 in account credit."), so an edit shows its effect
 * at once.
 */
export function RuleExample({
  kind,
  identity,
  draft,
}: {
  kind: ProgramKind;
  identity: Identity;
  draft: TermsDraft;
}) {
  const currency = draft.unit === "percent" ? "USD" : draft.unit;
  const [line] = exampleLines(
    kind,
    [{ key: "example", identity, draft: { ...draft, enabled: true } }],
    currency,
  ).lines;
  if (!line) return null;
  return (
    <p className="text-muted-foreground mt-1 text-[12px] leading-snug">
      <span className="text-foreground/70 font-medium">Example:</span>{" "}
      {line.text.replace(/^When /, "when ")}
    </p>
  );
}
