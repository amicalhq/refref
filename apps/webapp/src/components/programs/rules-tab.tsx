import { useState, type FormEvent, type ReactNode } from "react";
import { toast } from "@refref/ui/components/toast";
import { useQueries } from "@tanstack/react-query";
import { ChevronDown, Gift, History, Plus } from "lucide-react";
import {
  consoleContracts,
  type ConsoleOperation,
} from "@refref/api-contracts/apps/v1";
import {
  programRoles,
  type BeneficiaryRole,
  type ProgramKind,
} from "@refref/types";
import { EmptyState } from "@refref/ui/components/empty-state";
import {
  Frame,
  FrameHeader,
  FramePanel,
} from "@refref/ui/components/reui/frame";
import { Badge } from "@refref/ui/components/ui/badge";
import { Button } from "@refref/ui/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@refref/ui/components/ui/collapsible";
import { Input } from "@refref/ui/components/ui/input";
import { Switch } from "@refref/ui/components/ui/switch";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { formatDay, formatTimestamp } from "@refref/ui/lib/format";
import { cn } from "@refref/ui/lib/utils";
import {
  consoleQuery,
  useConsoleMutation,
  useConsoleQuery,
  useWorkspaceId,
} from "../../lib/console";
import {
  defaultDraft,
  draftFromTerms,
  ruleSentence,
  termsInput,
  type BenefitRule,
  type Program,
  type RewardTerms,
  type TermsDraft,
} from "./program-model";
import {
  fitDraft,
  RewardSentence,
  RuleExample,
  type Identity,
} from "./rule-sentence";

const createRequest = consoleContracts["benefitRules.create"].request;

const invalidates: ConsoleOperation[] = [
  "benefitRules.getByProgram",
  "benefitRules.terms",
];
const saved = () =>
  toast.success(
    "Reward saved. It applies from now on. Existing allowances and earned rewards do not change.",
  );
const failed = (error: { message: string }) => toast.error(error.message);

/**
 * Validates a rule with its terms as `benefitRules.create` does, including
 * the cross-field rules (a percentage needs a purchase, the referred
 * customer takes no cash). Returns the parsed request, or shows why not.
 */
function checkRule(
  programId: string,
  identity: Identity,
  draft: TermsDraft,
  changeNote: string,
  carried?: RewardTerms,
) {
  const terms = termsInput(draft, changeNote, carried);
  if ("problem" in terms) {
    toast.error(terms.problem);
    return undefined;
  }
  const result = createRequest.safeParse({
    programId,
    ...identity,
    terms: terms.input,
  });
  if (!result.success) {
    toast.error(result.error.issues.map((issue) => issue.message).join("; "));
    return undefined;
  }
  return result.data;
}

/**
 * Reward rules as sentences: one card per rule, each bold part an inline control. A change publishes a
 * new terms version with a note; the identity of a rule (event, role,
 * purpose) is fixed once it exists.
 */
export function RulesTab({
  projectId,
  program,
  startWithDraft = false,
}: {
  projectId: string;
  program: Program;
  /** Open a new rule at once when the Program has none (first setup). */
  startWithDraft?: boolean;
}) {
  const isAdmin = useIsWorkspaceAdmin();
  const rules = useConsoleQuery(
    "benefitRules.getByProgram",
    { programId: program.id },
    projectId,
  );
  const [adding, setAdding] = useState(false);
  const draftOpen =
    isAdmin === true &&
    (adding || (startWithDraft && rules.data?.length === 0));
  const sorted = [...(rules.data ?? [])].sort(
    (a, b) =>
      Number(a.purpose === "bonus") - Number(b.purpose === "bonus") ||
      a.initialEffectiveAt.getTime() - b.initialEffectiveAt.getTime(),
  );
  // The Program currency: a Program stores none, so it is the currency of
  // its first fixed reward (the terms the rule cards load), or USD.
  const workspaceId = useWorkspaceId();
  const currency = useQueries({
    queries: sorted.map((rule) =>
      consoleQuery(
        workspaceId,
        "benefitRules.terms",
        { ruleId: rule.id },
        projectId,
      ),
    ),
    combine: (results) =>
      results.flatMap((result) => result.data?.[0]?.currency ?? [])[0] ?? "USD",
  });

  return (
    <section className="space-y-3" aria-label="Reward rules">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-heading text-[15px] font-semibold">
            {program.kind === "loyalty"
              ? "What does each member earn?"
              : "What does each customer earn?"}
          </h2>
          <p className="text-muted-foreground max-w-2xl text-[13px]">
            Each rule pays one reward. An event and a role have one primary
            rule; bonus rules pay on top of it. Publishing a change starts a new
            version from now on; rewards already earned keep their terms.
          </p>
        </div>
        {isAdmin && !draftOpen && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus /> Add reward rule
          </Button>
        )}
      </div>
      {isAdmin === false && (
        <p className="text-muted-foreground bg-muted/50 rounded-lg px-3 py-2 text-[13px]">
          Only a Workspace owner or admin can change reward rules.
        </p>
      )}
      {rules.error && (
        <p role="alert" className="text-danger text-[13px]">
          {rules.error.message}
        </p>
      )}
      {rules.isLoading && (
        <div className="bg-muted h-36 animate-pulse rounded-xl" />
      )}
      {draftOpen && (
        <NewRuleCard
          projectId={projectId}
          program={program}
          currency={currency}
          hasPrimary={(role, eventType) =>
            sorted.some(
              (rule) =>
                rule.purpose === "primary" &&
                rule.beneficiaryRole === role &&
                rule.eventType === eventType,
            )
          }
          onDone={() => setAdding(false)}
        />
      )}
      {rules.data?.length === 0 && !draftOpen && (
        <EmptyState
          icon={<Gift />}
          title="No reward rules yet"
          description={
            program.kind === "loyalty"
              ? "Add a rule to reward members for purchases or for your own custom events."
              : "Add a rule to say what the referrer, and the customer they refer, earn."
          }
          action={
            isAdmin && (
              <Button size="sm" onClick={() => setAdding(true)}>
                <Plus /> Add reward rule
              </Button>
            )
          }
        />
      )}
      {sorted.map((rule) => (
        <RuleCard
          key={rule.id}
          projectId={projectId}
          program={program}
          rule={rule}
          editable={isAdmin === true}
        />
      ))}
    </section>
  );
}

/** One rule card: a header, the sentence, then actions and history. */
function RuleFrame({
  header,
  children,
  footer,
  history,
  highlighted,
}: {
  header: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  history?: ReactNode;
  highlighted?: boolean;
}) {
  return (
    <Frame spacing="sm" className={cn(highlighted && "ring-ring/40 ring-2")}>
      <FrameHeader className="flex-row flex-wrap items-center gap-2">
        {header}
      </FrameHeader>
      <FramePanel className="flex flex-col p-0">
        <div className="text-muted-foreground px-4 py-4 text-[15px] leading-9">
          {children}
        </div>
        {footer && (
          <div className="mt-auto flex flex-wrap items-center gap-2 border-t px-3 py-2">
            {footer}
          </div>
        )}
        {history}
      </FramePanel>
    </Frame>
  );
}

function RuleCard({
  projectId,
  program,
  rule,
  editable,
}: {
  projectId: string;
  program: Program;
  rule: BenefitRule;
  editable: boolean;
}) {
  const terms = useConsoleQuery(
    "benefitRules.terms",
    { ruleId: rule.id },
    projectId,
  );
  // Terms take effect at publication, so the newest version is in effect.
  const latest = terms.data?.[0];
  const [edit, setEdit] = useState<{ key: string; draft: TermsDraft }>();
  const [note, setNote] = useState("");
  const key = latest?.id ?? "none";
  const stored = latest ? draftFromTerms(latest) : undefined;
  const draft = edit?.key === key ? edit.draft : stored;
  const dirty =
    !!draft && !!stored && JSON.stringify(draft) !== JSON.stringify(stored);
  const publish = useConsoleMutation("benefitRules.publishTerms", {
    projectId,
    invalidates,
    onSuccess: () => {
      setEdit(undefined);
      setNote("");
      saved();
    },
    onError: failed,
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!draft || !latest) return;
    const checked = checkRule(
      program.id,
      {
        name: rule.name,
        purpose: rule.purpose,
        eventType: rule.eventType,
        beneficiaryRole: rule.beneficiaryRole,
      },
      draft,
      note,
      latest,
    );
    if (checked) publish.mutate({ ruleId: rule.id, terms: checked.terms });
  };

  return (
    <RuleFrame
      highlighted={dirty}
      header={
        <>
          <RuleName projectId={projectId} rule={rule} editable={editable} />
          <Badge variant="outline" className="h-5 text-[11px] font-normal">
            {rule.purpose === "primary" ? "Primary" : "Bonus"}
          </Badge>
          {latest && (
            <span className="text-muted-foreground font-mono text-[11px]">
              v{latest.version}
            </span>
          )}
          {draft && (
            <label className="text-muted-foreground ml-auto flex items-center gap-2 text-[12px]">
              {draft.enabled ? "On" : "Paused"}
              <Switch
                aria-label="Rule on"
                checked={draft.enabled}
                disabled={!editable}
                onCheckedChange={(enabled) =>
                  setEdit({ key, draft: { ...draft, enabled } })
                }
              />
            </label>
          )}
        </>
      }
      footer={
        dirty && (
          <form
            className="flex w-full flex-wrap items-center gap-2"
            onSubmit={submit}
          >
            <Input
              name="changeNote"
              aria-label="Change note"
              required
              maxLength={2000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Why this change? It shows in the version history."
              className="h-8 min-w-48 flex-1 text-[13px]"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setEdit(undefined);
                setNote("");
              }}
            >
              Discard
            </Button>
            <Button type="submit" size="sm" disabled={publish.isPending}>
              Publish changes
            </Button>
          </form>
        )
      }
      history={
        latest && terms.data ? (
          <>
            <VersionHistory
              versions={terms.data}
              rule={rule}
              kind={program.kind}
            />
          </>
        ) : undefined
      }
    >
      {terms.error && (
        <p role="alert" className="text-danger text-[13px]">
          {terms.error.message}
        </p>
      )}
      {draft ? (
        <>
          <RewardSentence
            projectId={projectId}
            kind={program.kind}
            identity={rule}
            draft={draft}
            onDraft={(next) => setEdit({ key, draft: next })}
            disabled={!editable}
          />
          <RuleExample kind={program.kind} identity={rule} draft={draft} />
        </>
      ) : (
        !terms.error && (
          <span className="bg-muted block h-6 w-3/4 animate-pulse rounded" />
        )
      )}
    </RuleFrame>
  );
}

/** The label of a rule, renamed in place by an admin. */
function RuleName({
  projectId,
  rule,
  editable,
}: {
  projectId: string;
  rule: BenefitRule;
  editable: boolean;
}) {
  const [name, setName] = useState(rule.name);
  const [shown, setShown] = useState(rule.name);
  if (shown !== rule.name) {
    setShown(rule.name);
    setName(rule.name);
  }
  const rename = useConsoleMutation("benefitRules.rename", {
    projectId,
    invalidates: ["benefitRules.getByProgram"],
    onSuccess: () => {
      toast.success("Rule renamed.");
    },
    onError: failed,
  });
  if (!editable)
    return <span className="text-[13px] font-medium">{rule.name}</span>;
  return (
    <form
      className="flex min-w-0 items-center gap-1"
      onSubmit={(event) => {
        event.preventDefault();
        rename.mutate({ ruleId: rule.id, name });
      }}
    >
      <input
        aria-label="Rule name"
        name="ruleName"
        required
        maxLength={200}
        value={name}
        onChange={(event) => setName(event.target.value)}
        className="field-sizing-content hover:bg-muted focus-visible:bg-muted focus-visible:ring-ring/50 min-w-[8ch] rounded-sm bg-transparent px-1 text-[13px] font-medium outline-none focus-visible:ring-2"
      />
      {name !== rule.name && (
        <Button
          type="submit"
          size="xs"
          variant="ghost"
          disabled={rename.isPending}
        >
          Rename
        </Button>
      )}
    </form>
  );
}

function NewRuleCard({
  projectId,
  program,
  currency,
  hasPrimary,
  onDone,
}: {
  projectId: string;
  program: Program;
  /** The currency a percent becomes when the event is not a purchase. */
  currency: string;
  hasPrimary: (role: BeneficiaryRole, eventType: string) => boolean;
  onDone: () => void;
}) {
  const roles = programRoles[program.kind];
  const firstRole = roles[0] ?? "referrer";
  const [identity, setIdentity] = useState<Identity>({
    name: "",
    purpose: hasPrimary(firstRole, "purchase") ? "bonus" : "primary",
    eventType: "purchase",
    beneficiaryRole: firstRole,
  });
  const [draft, setDraft] = useState(() => defaultDraft(firstRole));
  const [note, setNote] = useState("");
  const create = useConsoleMutation("benefitRules.create", {
    projectId,
    invalidates,
    onSuccess: () => {
      saved();
      onDone();
    },
    onError: failed,
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const checked = checkRule(program.id, identity, draft, note);
        if (checked) create.mutate(checked);
      }}
    >
      <RuleFrame
        highlighted
        header={
          <>
            <input
              name="name"
              aria-label="Rule name"
              required
              maxLength={200}
              value={identity.name}
              onChange={(event) =>
                setIdentity({ ...identity, name: event.target.value })
              }
              placeholder={
                program.kind === "loyalty"
                  ? "Name this rule, for example Purchase cashback"
                  : "Name this rule, for example Referrer commission"
              }
              className="placeholder:text-muted-foreground hover:bg-muted focus-visible:bg-muted focus-visible:ring-ring/50 min-w-0 flex-1 rounded-sm bg-transparent px-1 text-[13px] font-medium outline-none focus-visible:ring-2"
            />
            <select
              name="purpose"
              aria-label="Purpose"
              value={identity.purpose}
              onChange={(event) =>
                setIdentity({
                  ...identity,
                  purpose: event.target.value === "bonus" ? "bonus" : "primary",
                })
              }
              className="h-6 rounded-md border bg-transparent px-1.5 text-[12px]"
            >
              <option value="primary">Primary</option>
              <option value="bonus">Bonus</option>
            </select>
          </>
        }
        footer={
          <>
            <Input
              name="changeNote"
              aria-label="Change note"
              required
              maxLength={2000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="A note for the version history, for example Launch terms"
              className="h-8 min-w-48 flex-1 text-[13px]"
            />
            <Button type="button" size="sm" variant="outline" onClick={onDone}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={create.isPending}>
              Create reward rule
            </Button>
          </>
        }
      >
        <RewardSentence
          projectId={projectId}
          kind={program.kind}
          identity={identity}
          onIdentity={(next) => {
            setIdentity({ ...identity, ...next });
            setDraft(fitDraft(draft, { ...identity, ...next }, currency));
          }}
          draft={draft}
          onDraft={setDraft}
        />
        <RuleExample kind={program.kind} identity={identity} draft={draft} />
      </RuleFrame>
    </form>
  );
}

const principalLabels: Record<string, string> = {
  user: "Console user",
  api_key: "API key",
  system: "System",
};

/** The terms versions of a rule, newest first, in a disclosure. */
function VersionHistory({
  versions,
  rule,
  kind,
}: {
  versions: RewardTerms[];
  rule: BenefitRule;
  kind: ProgramKind;
}) {
  return (
    <Collapsible className="border-t">
      <CollapsibleTrigger className="text-muted-foreground hover:text-foreground group flex w-full items-center gap-1.5 px-3 py-2 text-[12px]">
        <History className="size-3.5" />
        Version history · {versions.length}{" "}
        {versions.length === 1 ? "version" : "versions"}
        <ChevronDown className="ml-auto size-3.5 transition-transform group-data-[panel-open]:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ol className="divide-y border-t">
          {versions.map((version, index) => (
            <li
              key={version.id}
              className="grid grid-cols-[3rem_1fr_auto] items-start gap-3 px-3 py-2 text-[12px]"
            >
              <span className="font-mono">v{version.version}</span>
              <div className="min-w-0 space-y-0.5">
                <div className={cn(index > 0 && "text-muted-foreground")}>
                  {ruleSentence(rule, version, kind)}
                  {!version.enabled && " (paused)"}
                </div>
                <div className="text-muted-foreground truncate">
                  “{version.changeNote}” ·{" "}
                  {principalLabels[version.author.split(":")[0] ?? ""] ??
                    version.author}
                </div>
              </div>
              <time
                dateTime={version.publishedAt.toISOString()}
                title={formatTimestamp(version.publishedAt)}
                className="text-muted-foreground tabular-nums"
              >
                {index === 0 ? "In effect · " : ""}
                {formatDay(version.publishedAt)}
              </time>
            </li>
          ))}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
}
