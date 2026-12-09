import { lazy, Suspense, useState, type ReactNode } from "react";
import { toast } from "@refref/ui/components/toast";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";
import {
  consoleContracts,
  type ConsoleRequest,
} from "@refref/api-contracts/apps/v1";
import {
  brandConfigSchema,
  defaultWidgetConfig,
  type ProgramKind,
  type WidgetConfigType,
} from "@refref/types";
import { Badge } from "@refref/ui/components/ui/badge";
import { Button } from "@refref/ui/components/ui/button";
import { Input } from "@refref/ui/components/ui/input";
import { Label } from "@refref/ui/components/ui/label";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@refref/ui/components/ui/select";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { cn } from "@refref/ui/lib/utils";
import { useConsoleMutation, useConsoleQuery } from "../../lib/console";
import { ConsoleError } from "../../lib/console-client";
import { currencies, kindLabels, termsInput } from "./program-model";
import { fitDraft, RewardSentence } from "./rule-sentence";
import { stepsOf, type SetupStep } from "./setup-steps";
import {
  blankRule,
  costLine,
  defaultOrderValue,
  draftChip,
  draftSentence,
  exampleLines,
  rewardStrength,
  rulesFromTemplate,
  withCurrency,
  type ProgramTemplate,
  type RewardStrength,
  type RuleDraft,
} from "./template-model";
import { offerFromDrafts } from "./program-offer";

// The Widget designer and its preview load with the Widget step, as in the
// Program editor, to keep the first load inside the bundle budget.
const WidgetDesigner = lazy(async () => ({
  default: (await import("./design-config")).WidgetDesigner,
}));

const stepInfo: Record<SetupStep, { title: string; hint: string }> = {
  basics: { title: "Basics", hint: "Name and landing page" },
  rewards: { title: "Rewards", hint: "Who earns what" },
  widget: { title: "Widget", hint: "What customers see" },
  review: { title: "Review", hint: "Check and create" },
};

const createRule = consoleContracts["benefitRules.create"].request;
const programName = consoleContracts["program.create"].request.shape.name;
const landingUrl = brandConfigSchema.shape.landingPageUrl;

/** Why a rule cannot be created as it stands, or `undefined`. */
function ruleProblem(rule: RuleDraft, rules: RuleDraft[]): string | undefined {
  // program.create takes at most this many rules.
  if (rules.indexOf(rule) >= maxRules)
    return `A Program starts with at most ${maxRules} rewards. Remove this one, and add it in the Rules tab after you create the Program.`;
  const terms = termsInput(rule.draft, "Created in the Program setup");
  if ("problem" in terms) return terms.problem;
  const result = createRule.safeParse({
    programId: "prg_setup",
    ...rule.identity,
    terms: terms.input,
  });
  if (!result.success)
    return result.error.issues.map((issue) => issue.message).join("; ");
  if (!rule.identity.name.trim()) return "Give the reward a name.";
  const same = rules.filter(
    (other) =>
      other.identity.purpose === "primary" &&
      other.identity.eventType === rule.identity.eventType &&
      other.identity.beneficiaryRole === rule.identity.beneficiaryRole,
  );
  if (rule.identity.purpose === "primary" && same[0]?.key !== rule.key)
    return "Another primary reward already pays for this event and role. Make this one a bonus, or change who earns it.";
  return undefined;
}

const maxRules = 20;

/**
 * The message of a refused create: a refusal of one rule names its reward,
 * for example `"Welcome credit": Cash is paid only to the referrer.`
 */
function refusalMessage(error: unknown, rules: { name: string }[]): string {
  const message = (error as Error).message;
  if (!(error instanceof ConsoleError)) return message;
  const named = error.details.flatMap(({ path, message: problem }) => {
    const index = /^rules\.(\d+)/.exec(path)?.[1];
    const rule = index === undefined ? undefined : rules[Number(index)];
    return rule ? [`"${rule.name}": ${problem}`] : [];
  });
  return named.length > 0 ? `${message} ${named.join(" ")}` : message;
}

/** What the operator sets up next, on the tab the new Program opens on. */
const nextStep: Record<ProgramKind, string> = {
  referral: "Install the Widget next.",
  loyalty: "Set up tracking next.",
};

/** The Basics that carry over when the operator picks another template. */
export interface SetupBasics {
  /** Set only when the operator changed the template's name. */
  name?: string;
  landing: string;
  currency: string;
}

interface SetupState {
  name: string;
  landing: string;
  currency: string;
  /** The average first order, for the example and the reward ratings. */
  orderValue: string;
  rules: RuleDraft[];
  widget: WidgetConfigType;
}

const initialState = (
  kind: ProgramKind,
  template: ProgramTemplate | undefined,
  carry: SetupBasics | undefined,
): SetupState => ({
  name: carry?.name ?? template?.name ?? "",
  landing: carry?.landing ?? "",
  currency: carry?.currency ?? "USD",
  orderValue: "",
  rules: template
    ? rulesFromTemplate(template, carry?.currency ?? "USD")
    : [blankRule(kind, carry?.currency ?? "USD")],
  widget: {
    ...defaultWidgetConfig,
    ...(template && {
      title: template.widget.title,
      subtitle: template.widget.subtitle,
      launcher: {
        ...defaultWidgetConfig.launcher,
        text: template.widget.triggerText,
      },
      shareMessage: template.widget.shareMessage,
    }),
  },
});

/**
 * The guided setup of a new Program: Basics → Rewards → Widget → Review,
 * with the template's values filled in. Nothing is saved before "Save as
 * draft" or "Go live"; then the Program, its Widget, and its rules are
 * created in one transaction, so a Program is never left half made, and the
 * editor opens on its next step.
 */
export function ProgramSetup({
  projectId,
  kind,
  template,
  carry,
  step,
  onStep,
  onChangeTemplate,
  onCreated,
}: {
  projectId: string;
  kind: ProgramKind;
  template: ProgramTemplate | undefined;
  step: SetupStep;
  onStep: (step: SetupStep) => void;
  /** Basics kept from the template the operator left. */
  carry?: SetupBasics;
  onChangeTemplate: (basics: SetupBasics) => void;
  /** After the Program exists with its Widget and rules. */
  onCreated: (programId: string) => void;
}) {
  const [state, setState] = useState(() => initialState(kind, template, carry));
  const [checked, setChecked] = useState<Set<SetupStep>>(new Set());
  const [progress, setProgress] = useState<string | null>(null);
  // Only an owner or admin can create a Program; a member sees why at once
  // rather than a refusal at the end.
  const isAdmin = useIsWorkspaceAdmin();
  const canCreate = isAdmin === true;
  const steps = stepsOf(kind);
  const index = steps.indexOf(step);
  const set = (patch: Partial<SetupState>) =>
    setState((current) => ({ ...current, ...patch }));

  const nameError = programName.safeParse(state.name.trim()).success
    ? undefined
    : "Give the Program a name.";
  // An empty landing page is allowed: the Program shares codes.
  const landing = state.landing.trim();
  const landingError =
    !landing || landingUrl.safeParse(landing).success
      ? undefined
      : "Enter the page where referred people land, starting with https://.";
  const units = useConsoleQuery("customUnits.getAll", {}, projectId);
  // The custom units of the rules, by key. Those that the Project lacks are
  // created with the Program; an archived one cannot be
  // picked by a new rule. Nothing is decided before the list loads.
  const ruleUnits = new Map(
    state.rules.flatMap(({ draft }) =>
      draft.benefitKind === "custom" && draft.customUnit
        ? [[draft.customUnit.key, draft.customUnit] as const]
        : [],
    ),
  );
  const unitsReady = ruleUnits.size === 0 || units.isSuccess;
  const known = new Map(units.data?.map((unit) => [unit.key, unit]));
  const newUnits = units.isSuccess
    ? [...ruleUnits.values()].filter((unit) => !known.has(unit.key))
    : [];
  const unitProblem = (rule: RuleDraft) => {
    const key =
      rule.draft.benefitKind === "custom" && rule.draft.customUnit?.key;
    return key && known.get(key)?.archivedAt
      ? `The unit ${key} is archived in this Project. Restore it in Custom units, or pick another unit.`
      : undefined;
  };

  const ruleProblems = new Map(
    state.rules.map((rule) => [
      rule.key,
      ruleProblem(rule, state.rules) ?? unitProblem(rule),
    ]),
  );
  const problemsOf = (target: SetupStep) =>
    target === "basics"
      ? [nameError, landingError].filter(Boolean).length
      : target === "rewards"
        ? state.rules.length === 0
          ? 1
          : [...ruleProblems.values()].filter(Boolean).length
        : 0;
  const show = (target: SetupStep) => checked.has(target);

  const create = useConsoleMutation("program.create", {
    projectId,
    invalidates: ["program.getAll"],
  });
  const publish = useConsoleMutation("program.publish", {
    projectId,
    invalidates: ["program.getAll", "program.getById"],
  });
  const addUnit = useConsoleMutation("customUnits.create", {
    projectId,
    invalidates: ["customUnits.getAll"],
  });

  const goTo = (target: SetupStep) => {
    // Leaving a step checks it, so its problems show when the operator
    // comes back or tries to create.
    setChecked((current) => new Set([...current, step]));
    onStep(target);
  };
  const next = () => {
    setChecked((current) => new Set([...current, step]));
    if (problemsOf(step) > 0) return;
    const following = steps[index + 1];
    if (following) onStep(following);
  };

  /** Creates the draft, then publishes it when `goLive`. */
  const submit = async (goLive: boolean) => {
    if (!canCreate) return;
    setChecked(new Set(steps));
    const blocking = steps.find((target) => problemsOf(target) > 0);
    if (blocking) {
      onStep(blocking);
      return;
    }
    const fail = (message: string) => {
      setProgress(null);
      toast.error(message);
    };
    const changeNote = template
      ? `Created from the "${template.name}" template`
      : "Created in the Program setup";
    const rules: NonNullable<ConsoleRequest<"program.create">["rules"]> = [];
    for (const rule of state.rules) {
      const terms = termsInput(rule.draft, changeNote);
      if ("problem" in terms) return fail(terms.problem);
      rules.push({
        ...rule.identity,
        name: rule.identity.name.trim(),
        terms: terms.input,
      });
    }
    // The custom units are Project-level, so they exist before the Program;
    // a unit that another tab created meanwhile is reused.
    if (newUnits.length > 0) setProgress("Creating the custom units…");
    const unitErrors = await Promise.all(
      newUnits.map((unit) =>
        addUnit.mutateAsync(unit).then(
          () => undefined,
          (error: unknown) =>
            error instanceof ConsoleError && error.code === "CONFLICT"
              ? undefined
              : `The unit ${unit.key} was not created: ${(error as Error).message}`,
        ),
      ),
    );
    const unitError = unitErrors.find(Boolean);
    if (unitError) return fail(unitError);
    // The Program, its Widget, and its rules are created in one transaction:
    // a refused rule creates nothing.
    setProgress("Creating the Program…");
    const program = await create
      .mutateAsync({
        name: state.name.trim(),
        kind,
        ...(landing && { landingPageUrl: landing }),
        ...(kind === "referral" && { widgetConfig: state.widget }),
        rules,
      })
      .catch((error: unknown) => {
        fail(refusalMessage(error, rules));
        return undefined;
      });
    if (!program) return;
    const name = state.name.trim();
    if (goLive) {
      setProgress("Going live…");
      // The draft stays when the server refuses it; its page shows why.
      const refusal = await publish.mutateAsync({ id: program.id }).then(
        () => undefined,
        (error: unknown) => (error as Error).message,
      );
      if (refusal) toast.error(`${name} is saved as a draft. ${refusal}`);
      else toast.success(`${name} is live. ${nextStep[kind]}`);
    } else
      toast.success(`${name} is saved as a draft. Go live when it is ready.`);
    onCreated(program.id);
  };

  const creating = progress !== null;
  // The example and the ratings use the operator's order value, if any.
  const typedOrder = Number(state.orderValue);
  const orderValue =
    state.orderValue.trim() && Number.isFinite(typedOrder) && typedOrder > 0
      ? typedOrder
      : defaultOrderValue;
  const orderText = new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: state.currency,
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(orderValue);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <nav
        aria-label="Setup steps"
        className="min-w-0 lg:sticky lg:top-4 lg:self-start"
      >
        <div className="text-muted-foreground mb-3 space-y-0.5 text-[12px]">
          <div>
            {template ? (
              <>
                From <span className="text-foreground">{template.name}</span>
              </>
            ) : (
              `New ${kindLabels[kind].toLowerCase()} Program`
            )}
          </div>
          <button
            type="button"
            onClick={() =>
              onChangeTemplate({
                ...(state.name.trim() &&
                  state.name !== template?.name && { name: state.name }),
                landing: state.landing,
                currency: state.currency,
              })
            }
            disabled={creating}
            className="hover:text-foreground underline underline-offset-2"
          >
            Choose another template
          </button>
        </div>
        <ol className="flex gap-1 lg:flex-col">
          {steps.map((target, position) => {
            const current = target === step;
            const done = position < index && problemsOf(target) === 0;
            const flagged = show(target) && problemsOf(target) > 0;
            return (
              <li
                key={target}
                className={cn(
                  "min-w-0 sm:flex-1 lg:flex-none",
                  current && "flex-1",
                )}
              >
                <button
                  type="button"
                  aria-current={current ? "step" : undefined}
                  disabled={creating}
                  onClick={() => goTo(target)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors",
                    current ? "bg-muted" : "hover:bg-muted/50",
                  )}
                >
                  <span
                    className={cn(
                      "grid size-6 shrink-0 place-items-center rounded-full border text-[11px] font-semibold tabular-nums",
                      current &&
                        "border-foreground bg-foreground text-background",
                      done && "border-success bg-success-soft text-success",
                      flagged && "border-danger text-danger",
                    )}
                  >
                    {done ? <Check className="size-3.5" /> : position + 1}
                  </span>
                  {/* On a phone only the current step keeps its title. */}
                  <span
                    className={cn(
                      "min-w-0 leading-tight",
                      !current && "hidden sm:block",
                    )}
                  >
                    <span className="block truncate text-[13px] font-medium">
                      {stepInfo[target].title}
                    </span>
                    <span
                      className={cn(
                        "hidden truncate text-[11px] sm:block",
                        flagged ? "text-danger" : "text-muted-foreground",
                      )}
                    >
                      {flagged ? "Needs a fix" : stepInfo[target].hint}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        <Summary
          name={state.name}
          kind={kind}
          rules={state.rules}
          widgetTitle={kind === "referral" ? state.widget.title : undefined}
        />
      </nav>

      <section className="min-w-0 space-y-4 pb-20">
        <header className="space-y-1">
          <h2 className="font-heading text-[20px] font-semibold tracking-tight">
            {stepHeadings[step](kind)}
          </h2>
          <p className="text-muted-foreground text-[13px]">
            {stepDescriptions[step](kind)}
          </p>
        </header>

        {step === "basics" && (
          <div className="bg-card max-w-xl space-y-4 rounded-xl border p-4">
            <Field
              id="program-name"
              label="Program name"
              hint="Only your team sees it."
              error={show("basics") ? nameError : undefined}
            >
              <Input
                id="program-name"
                name="name"
                value={state.name}
                onChange={(event) => set({ name: event.target.value })}
                placeholder={programNamePlaceholders[kind]}
              />
            </Field>
            <Field
              id="program-landing"
              label="Landing page"
              hint="Where a shared link takes people, for example your signup page. Empty: customers share a code."
              error={show("basics") ? landingError : undefined}
            >
              <Input
                id="program-landing"
                name="landingPageUrl"
                type="url"
                inputMode="url"
                value={state.landing}
                onChange={(event) => set({ landing: event.target.value })}
                placeholder="https://example.com/signup"
              />
            </Field>
            <Field
              id="program-currency"
              label="Currency"
              hint="Fixed rewards are paid in it."
            >
              <Select
                value={state.currency}
                onValueChange={(value) =>
                  value &&
                  set({
                    currency: value,
                    rules: withCurrency(state.rules, value),
                  })
                }
                items={Object.fromEntries(currencies.map((c) => [c, c]))}
              >
                <SelectTrigger id="program-currency" className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {currencies.map((currency) => (
                    <SelectItem key={currency} value={currency}>
                      {currency}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
        )}

        {step === "rewards" && (
          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="space-y-3">
              {state.rules.map((rule) => {
                const problem = show("rewards")
                  ? ruleProblems.get(rule.key)
                  : undefined;
                const update = (patch: Partial<RuleDraft>) =>
                  set({
                    rules: state.rules.map((item) =>
                      item.key === rule.key ? { ...item, ...patch } : item,
                    ),
                  });
                return (
                  <div
                    key={rule.key}
                    className={cn(
                      "bg-card rounded-xl border",
                      problem && "border-danger/50",
                    )}
                  >
                    <div className="flex items-center gap-2 border-b px-3 py-2">
                      <Input
                        aria-label="Reward name"
                        value={rule.identity.name}
                        onChange={(event) =>
                          update({
                            identity: {
                              ...rule.identity,
                              name: event.target.value,
                            },
                          })
                        }
                        className="h-7 w-48 min-w-0 shrink text-[13px] font-medium"
                      />
                      <Select
                        value={rule.identity.purpose}
                        onValueChange={(value) =>
                          value &&
                          update({
                            identity: {
                              ...rule.identity,
                              purpose: value === "bonus" ? "bonus" : "primary",
                            },
                          })
                        }
                        items={{ primary: "Primary", bonus: "Bonus" }}
                      >
                        <SelectTrigger
                          size="sm"
                          aria-label="Reward type"
                          className="h-7 text-[12px]"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="primary">Primary</SelectItem>
                          <SelectItem value="bonus">Bonus</SelectItem>
                        </SelectContent>
                      </Select>
                      <span className="ml-auto flex shrink-0 items-center gap-1">
                        <Strength
                          rating={rewardStrength(rule.draft, orderValue)}
                          orderText={orderText}
                        />
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${rule.identity.name || "this reward"}`}
                          disabled={state.rules.length === 1}
                          onClick={() =>
                            set({
                              rules: state.rules.filter(
                                (item) => item.key !== rule.key,
                              ),
                            })
                          }
                          className="text-muted-foreground"
                        >
                          <Trash2 />
                        </Button>
                      </span>
                    </div>
                    <div className="px-3 py-3 text-[14px] leading-loose">
                      <RewardSentence
                        projectId={projectId}
                        kind={kind}
                        identity={rule.identity}
                        onIdentity={(patch) => {
                          const identity = { ...rule.identity, ...patch };
                          update({
                            identity,
                            draft: fitDraft(
                              rule.draft,
                              identity,
                              state.currency,
                            ),
                          });
                        }}
                        draft={rule.draft}
                        onDraft={(draft) => update({ draft })}
                      />
                    </div>
                    {problem && (
                      <p
                        role="alert"
                        className="text-danger border-t px-3 py-2 text-[12px]"
                      >
                        {problem}
                      </p>
                    )}
                  </div>
                );
              })}
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  set({
                    rules: [
                      ...state.rules,
                      {
                        ...blankRule(kind, state.currency),
                        identity: {
                          ...blankRule(kind, state.currency).identity,
                          name: `Reward ${state.rules.length + 1}`,
                          purpose: state.rules.length > 0 ? "bonus" : "primary",
                        },
                      },
                    ],
                  })
                }
              >
                <Plus /> Add a reward
              </Button>
            </div>
            <Example
              kind={kind}
              rules={state.rules}
              currency={state.currency}
              order={orderValue}
              orderInput={state.orderValue}
              onOrderInput={(value) => set({ orderValue: value })}
            />
          </div>
        )}

        {step === "widget" && (
          <Suspense fallback={<Skeleton className="h-[32rem] rounded-xl" />}>
            <WidgetDesigner
              projectId={projectId}
              offer={offerFromDrafts(state.rules)}
              config={state.widget}
              onConfig={(next) =>
                setState((current) => ({
                  ...current,
                  widget:
                    typeof next === "function" ? next(current.widget) : next,
                }))
              }
            />
          </Suspense>
        )}

        {step === "review" && (
          <div className="grid max-w-3xl gap-3">
            <ReviewCard
              title="Basics"
              onEdit={() => goTo("basics")}
              problems={show("basics") ? problemsOf("basics") : 0}
            >
              <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5 text-[13px]">
                <dt className="text-muted-foreground">Name</dt>
                <dd>{state.name.trim() || "-"}</dd>
                <dt className="text-muted-foreground">Kind</dt>
                <dd>{kindLabels[kind]}</dd>
                <dt className="text-muted-foreground">Landing page</dt>
                <dd className="truncate">{state.landing.trim() || "-"}</dd>
                <dt className="text-muted-foreground">Currency</dt>
                <dd>{state.currency}</dd>
              </dl>
            </ReviewCard>
            <ReviewCard
              title={`Rewards (${state.rules.length})`}
              onEdit={() => goTo("rewards")}
              problems={show("rewards") ? problemsOf("rewards") : 0}
            >
              <ul className="space-y-2 text-[13px]">
                {state.rules.map((rule) => (
                  <li key={rule.key}>
                    <span className="font-medium">{rule.identity.name}</span>
                    {rule.identity.purpose === "bonus" && (
                      <Badge
                        variant="outline"
                        className="ml-1.5 text-[10px] font-normal"
                      >
                        Bonus
                      </Badge>
                    )}
                    <span className="text-muted-foreground block">
                      {draftSentence(kind, rule)}
                    </span>
                  </li>
                ))}
              </ul>
              {newUnits.length > 0 && (
                <p className="text-muted-foreground mt-3 text-[12px]">
                  Creates the custom {newUnits.length === 1 ? "unit" : "units"}{" "}
                  {newUnits
                    .map((unit) => `${unit.namePlural} (${unit.key})`)
                    .join(", ")}{" "}
                  for this Project. Your product grants them when RefRef sends
                  each reward.
                </p>
              )}
            </ReviewCard>
            {kind === "referral" && (
              <ReviewCard title="Widget" onEdit={() => goTo("widget")}>
                <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5 text-[13px]">
                  <dt className="text-muted-foreground">Button</dt>
                  <dd>{state.widget.launcher.text}</dd>
                  <dt className="text-muted-foreground">Title</dt>
                  <dd>{state.widget.title}</dd>
                  <dt className="text-muted-foreground">Subtitle</dt>
                  <dd className="text-muted-foreground">
                    {state.widget.subtitle}
                  </dd>
                </dl>
              </ReviewCard>
            )}
            <p className="text-muted-foreground text-[12px]">
              Go live to take referrals now, or save a draft that nobody sees
              until you go live. Rewards are earned once your server sends
              events
              {kind === "referral" ? " and the Widget is installed" : ""}; the
              next screen shows how.
            </p>
          </div>
        )}

        <div className="bg-background/90 supports-[backdrop-filter]:bg-background/70 sticky bottom-0 z-10 -mx-1 flex items-center gap-2 border-t px-1 py-3 backdrop-blur">
          {index > 0 && (
            <Button
              variant="outline"
              disabled={creating}
              onClick={() => goTo(steps[index - 1] ?? step)}
            >
              <ArrowLeft /> Back
            </Button>
          )}
          <span
            aria-live="polite"
            className="text-muted-foreground ml-auto text-[12px]"
          >
            {progress ??
              (show(step) && problemsOf(step) > 0
                ? `${problemsOf(step)} to fix on this step`
                : step === "review" && isAdmin === false
                  ? "Only a Workspace owner or admin can create it"
                  : `Step ${index + 1} of ${steps.length}`)}
          </span>
          {step === "review" ? (
            <>
              <Button
                variant="outline"
                disabled={creating || !canCreate || !unitsReady}
                onClick={() => void submit(false)}
              >
                Save as draft
              </Button>
              <Button
                disabled={creating || !canCreate || !unitsReady}
                onClick={() => void submit(true)}
              >
                {creating ? <Loader2 className="animate-spin" /> : <Check />}
                Go live
              </Button>
            </>
          ) : (
            <Button onClick={next}>
              Continue <ArrowRight />
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}

const programNamePlaceholders: Record<ProgramKind, string> = {
  referral: "Friends & Family",
  loyalty: "Members rewards",
};

const stepHeadings: Record<SetupStep, (kind: ProgramKind) => string> = {
  basics: () => "Name your Program",
  rewards: (kind) =>
    kind === "loyalty"
      ? "What do members earn?"
      : "What do referrers and friends earn?",
  widget: () => "Make the Widget yours",
  review: () => "Check and create",
};

const stepDescriptions: Record<SetupStep, (kind: ProgramKind) => string> = {
  basics: () => "You can change these later in the Program's settings.",
  rewards: () =>
    "Each reward is a sentence; change any bold part. The example shows what one customer would get.",
  widget: () =>
    "Customers open the Widget in your app to share their link. The preview updates as you type.",
  review: () =>
    "Nothing is saved until you save a draft or go live. A draft is not public.",
};

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-[13px]">
        {label}
      </Label>
      {children}
      {error ? (
        <p role="alert" className="text-danger text-[12px]">
          {error}
        </p>
      ) : (
        hint && <p className="text-muted-foreground text-[12px]">{hint}</p>
      )}
    </div>
  );
}

/** The rules played out on one customer, as they change. */
function Example({
  kind,
  rules,
  currency,
  order,
  orderInput,
  onOrderInput,
}: {
  kind: ProgramKind;
  rules: RuleDraft[];
  currency: string;
  order: number;
  orderInput: string;
  onOrderInput: (value: string) => void;
}) {
  const { setup, lines } = exampleLines(kind, rules, currency, order);
  const cost = costLine(kind, rules, currency, order);
  return (
    <aside className="bg-muted/30 rounded-xl border p-4 xl:sticky xl:top-4">
      <div className="text-[12px] font-medium">How it plays out</div>
      <label className="text-muted-foreground mt-2 flex items-center justify-between gap-2 text-[12px]">
        {kind === "loyalty" ? "Average order" : "Average first order"}
        <span className="relative">
          <span className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-[12px]">
            {currency}
          </span>
          <Input
            name="orderValue"
            inputMode="decimal"
            value={orderInput}
            placeholder={String(defaultOrderValue)}
            onChange={(event) => onOrderInput(event.target.value)}
            className="h-7 w-28 pl-11 text-right text-[12px] tabular-nums"
          />
        </span>
      </label>
      <p className="text-muted-foreground mt-3 text-[12px]">{setup}</p>
      <ul className="mt-3 space-y-2">
        {lines.map((line) => (
          <li key={line.key} className="flex gap-2 text-[13px] leading-snug">
            <span
              aria-hidden
              className="bg-brand-gradient mt-1.5 size-1.5 shrink-0 rounded-full"
            />
            {line.text}
          </li>
        ))}
        {lines.length === 0 && (
          <li className="text-muted-foreground text-[13px]">
            Fix the amounts to see the example.
          </li>
        )}
      </ul>
      {cost && (
        <p className="mt-3 border-t pt-3 text-[12px] leading-snug">{cost}</p>
      )}
    </aside>
  );
}

function ReviewCard({
  title,
  onEdit,
  problems = 0,
  children,
}: {
  title: string;
  onEdit: () => void;
  problems?: number;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "bg-card rounded-xl border",
        problems > 0 && "border-danger/50",
      )}
    >
      <div className="flex items-center justify-between border-b px-4 py-2">
        <span className="text-[13px] font-medium">
          {title}
          {problems > 0 && (
            <span className="text-danger ml-2 text-[12px] font-normal">
              {problems} to fix
            </span>
          )}
        </span>
        <Button variant="ghost" size="sm" onClick={onEdit}>
          Edit
        </Button>
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

const strengthStyles: Record<
  RewardStrength,
  { label: string; className: string; hint: string }
> = {
  low: {
    label: "Low",
    className: "bg-warning-soft text-warning",
    hint: "Customers may not notice it.",
  },
  good: {
    label: "Good",
    className: "bg-success-soft text-success",
    hint: "In the usual range of 5% to 25% of the first order.",
  },
  generous: {
    label: "Generous",
    className: "bg-info-soft text-info",
    hint: "Above the usual range; check what each customer costs.",
  },
};

/** How attractive a reward is, against the order value of the example. */
function Strength({
  rating,
  orderText,
}: {
  rating: ReturnType<typeof rewardStrength>;
  orderText: string;
}) {
  if (!rating) return null;
  const style = strengthStyles[rating.strength];
  const share = Math.round(rating.share * 100);
  return (
    <span
      title={`${share}% of a ${orderText} order. ${style.hint}`}
      className={cn(
        "shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap",
        style.className,
      )}
    >
      {style.label} · {share}%
    </span>
  );
}

/** The Program so far, beside the steps on wide screens. */
function Summary({
  name,
  kind,
  rules,
  widgetTitle,
}: {
  name: string;
  kind: ProgramKind;
  rules: RuleDraft[];
  widgetTitle: string | undefined;
}) {
  return (
    <div className="bg-card mt-4 hidden space-y-2.5 rounded-xl border p-3 lg:block">
      <div className="min-w-0">
        <div className="text-muted-foreground text-[11px]">
          {kindLabels[kind]} Program
        </div>
        <div className="truncate text-[13px] font-medium">
          {name.trim() || "Unnamed"}
        </div>
      </div>
      <ul className="flex flex-wrap gap-1">
        {rules.map((rule) => {
          const chip = draftChip(rule, kind);
          return (
            <li
              key={rule.key}
              className="bg-muted/60 inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px]"
            >
              <span className="text-muted-foreground">{chip.who}</span>
              <span className="font-medium">{chip.reward}</span>
            </li>
          );
        })}
      </ul>
      {widgetTitle && (
        <div className="text-muted-foreground truncate border-t pt-2 text-[11px]">
          Widget: <span className="text-foreground">{widgetTitle}</span>
        </div>
      )}
    </div>
  );
}
