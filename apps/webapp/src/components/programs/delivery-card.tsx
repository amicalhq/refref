import { useId, useState } from "react";
import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { toast } from "@refref/ui/components/toast";
import type { ConsoleResponse } from "@refref/api-contracts/apps/v1";
import {
  benefitKinds,
  fulfillmentMethodsByKind,
  type BenefitKind,
  type FulfillmentMethod,
} from "@refref/types";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";
import { Button } from "@refref/ui/components/ui/button";
import {
  RadioGroup,
  RadioGroupItem,
} from "@refref/ui/components/ui/radio-group";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { cn } from "@refref/ui/lib/utils";
import {
  consoleQuery,
  useConsoleMutation,
  useConsoleQuery,
  useWorkspaceId,
} from "../../lib/console";
import { methodOption } from "../../lib/delivery";
import { benefitLabel } from "../../lib/reward-rows";
import type { Program } from "./program-model";
import { SettingsRow } from "./settings-row";

type Settings = ConsoleResponse<"deliverySettings.get">;

/** The settings field of each benefit kind. */
const fieldOf = {
  cash: "cashMethod",
  credit: "creditMethod",
  discount: "discountMethod",
  custom: "customMethod",
} as const satisfies Record<BenefitKind, keyof Settings>;

/** What each benefit kind is, under its label. */
const kindHelp: Record<BenefitKind, string> = {
  cash: "Money that a referrer earns.",
  credit: "Credit on the customer's account in your product.",
  discount: "A discount on the customer's next payment.",
  custom: "A quantity of one of your custom units.",
};

/**
 * The kinds that the rules of a Program pay now: the kind of each newest
 * terms version. A rule whose terms did not load would hide its kind, so its
 * error comes along.
 */
const paidKinds = (
  results: UseQueryResult<ConsoleResponse<"benefitRules.terms">>[],
) => ({
  kinds: benefitKinds.filter((kind) =>
    results.some((result) => result.data?.[0]?.benefitKind === kind),
  ),
  error: results.find((result) => result.error)?.error ?? null,
  loading: results.some((result) => result.isPending),
});

/**
 * How a Program delivers each kind of reward that its rules pay: through the
 * operator's product, or by hand. A change applies to the Rewards earned
 * after it.
 */
export function DeliveryCard({
  projectId,
  program,
}: {
  projectId: string;
  program: Program;
}) {
  const role = useIsWorkspaceAdmin();
  const isAdmin = role === true;
  const workspaceId = useWorkspaceId();
  const rules = useConsoleQuery(
    "benefitRules.getByProgram",
    { programId: program.id },
    projectId,
  );
  const paid = useQueries({
    queries: (rules.data ?? []).map((rule) =>
      consoleQuery(
        workspaceId,
        "benefitRules.terms",
        { ruleId: rule.id },
        projectId,
      ),
    ),
    combine: paidKinds,
  });
  const settings = useConsoleQuery(
    "deliverySettings.get",
    { programId: program.id },
    projectId,
  );

  const [methods, setMethods] = useState<
    Partial<Record<BenefitKind, FulfillmentMethod>>
  >({});
  const updateDelivery = useConsoleMutation("deliverySettings.update", {
    projectId,
    invalidates: ["deliverySettings.get"],
    onSuccess: () => {
      setMethods({});
      toast.success(
        "Delivery saved. It applies to rewards earned from now on.",
      );
    },
    onError: (error) => toast.error(error.message),
  });

  const saved = settings.data;
  const methodOf = (kind: BenefitKind) =>
    methods[kind] ?? saved?.[fieldOf[kind]];
  const changedKinds = paid.kinds.filter(
    (kind) =>
      methods[kind] !== undefined && methods[kind] !== saved?.[fieldOf[kind]],
  );
  const dirty = changedKinds.length > 0;
  const saving = updateDelivery.isPending;
  const canSave = isAdmin && dirty && !saving;

  const save = () => {
    if (!canSave) return;
    // The contract types the methods of each kind: narrow each change.
    const pick = <Method extends FulfillmentMethod>(
      kind: BenefitKind,
      allowed: readonly Method[],
    ) =>
      changedKinds.includes(kind)
        ? allowed.find((method) => method === methods[kind])
        : undefined;
    updateDelivery.mutate({
      programId: program.id,
      cashMethod: pick("cash", fulfillmentMethodsByKind.cash),
      creditMethod: pick("credit", fulfillmentMethodsByKind.credit),
      discountMethod: pick("discount", fulfillmentMethodsByKind.discount),
      customMethod: pick("custom", fulfillmentMethodsByKind.custom),
    });
  };

  const loading = rules.isLoading || paid.loading || settings.isLoading;
  const error = rules.error ?? paid.error ?? settings.error;

  return (
    <Frame spacing="sm">
      <FrameHeader>
        <FrameTitle className="text-[13px] font-medium">Delivery</FrameTitle>
        <FrameDescription className="text-[11px]">
          How each reward of this Program reaches its recipient. A change
          applies to rewards earned after you save it; rewards earned before
          keep their delivery.
          {role === false && " Only a Workspace owner or admin can change it."}
        </FrameDescription>
      </FrameHeader>
      <FramePanel className="divide-y p-0">
        {error ? (
          <p role="alert" className="text-danger px-4 py-3 text-[13px]">
            {error.message}
          </p>
        ) : loading || !saved ? (
          <div className="space-y-2 p-4" aria-busy="true">
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-16 w-full" />
          </div>
        ) : paid.kinds.length === 0 ? (
          <p className="text-muted-foreground px-4 py-3 text-[13px]">
            This Program has no reward rules yet. Add a rule, then choose how
            RefRef delivers its reward.
          </p>
        ) : (
          <>
            {paid.kinds.map((kind) => (
              <KindRow
                key={kind}
                kind={kind}
                value={methodOf(kind)}
                options={saved.options[kind]}
                disabled={!isAdmin || saving}
                onChange={(method) =>
                  setMethods((current) => ({ ...current, [kind]: method }))
                }
              />
            ))}
            {isAdmin && (
              <div className="flex items-center justify-end gap-2 px-4 py-3">
                {dirty && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => setMethods({})}
                  >
                    Discard
                  </Button>
                )}
                <Button size="sm" disabled={!canSave} onClick={save}>
                  Save delivery
                </Button>
              </div>
            )}
          </>
        )}
      </FramePanel>
    </Frame>
  );
}

/** The methods of one benefit kind. */
function KindRow({
  kind,
  value,
  options,
  disabled,
  onChange,
}: {
  kind: BenefitKind;
  value: FulfillmentMethod | undefined;
  /** The methods that the Program can choose for the kind. */
  options: FulfillmentMethod[];
  disabled: boolean;
  onChange: (method: FulfillmentMethod) => void;
}) {
  const id = useId();
  const methods: readonly FulfillmentMethod[] = fulfillmentMethodsByKind[kind];
  return (
    <SettingsRow id={id} label={benefitLabel(kind)} help={kindHelp[kind]}>
      <RadioGroup
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-help`}
        value={value ?? ""}
        disabled={disabled}
        onValueChange={(next) => {
          const method = methods.find((option) => option === next);
          if (method) onChange(method);
        }}
        className="gap-1.5"
      >
        {methods.map((method) => {
          const option = methodOption(method, kind);
          const available = options.includes(method);
          return (
            <label
              key={method}
              className={cn(
                "flex items-start gap-3 rounded-lg border px-3 py-2 text-[13px]",
                value === method && "border-foreground/40 bg-muted/50",
                available && !disabled
                  ? "cursor-pointer"
                  : "cursor-not-allowed",
              )}
            >
              <RadioGroupItem
                value={method}
                aria-label={option.label}
                disabled={!available}
                className="mt-0.5"
              />
              <span className="min-w-0">
                <span
                  className={cn(
                    "block font-medium",
                    !available && "text-muted-foreground",
                  )}
                >
                  {option.label}
                </span>
                <span className="text-muted-foreground block text-[12px]">
                  {option.help}
                </span>
              </span>
            </label>
          );
        })}
      </RadioGroup>
    </SettingsRow>
  );
}
