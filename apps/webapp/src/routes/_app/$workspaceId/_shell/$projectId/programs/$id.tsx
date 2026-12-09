import { lazy, Suspense, type ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight } from "lucide-react";
import type { ProgramKind } from "@refref/types";
import { EntityStatus } from "@refref/ui/components/entity-status";
import { PageHeader } from "@refref/ui/components/page-header";
import { Button } from "@refref/ui/components/ui/button";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import {
  Stepper,
  StepperIndicator,
  StepperItem,
  StepperSeparator,
  StepperTitle,
  StepperTrigger,
} from "@refref/ui/components/ui/stepper";
import { formatDay } from "@refref/ui/lib/format";
import { cn } from "@refref/ui/lib/utils";
import {
  tabListClass,
  tabTriggerClass,
} from "@refref/ui/components/tab-styles";
import {
  kindLabels,
  type Program,
} from "../../../../../../components/programs/program-model";
import {
  LifecycleActions,
  LifecycleNotice,
} from "../../../../../../components/programs/program-lifecycle";
import { DuplicateProgramButton } from "../../../../../../components/programs/duplicate-program";
import { useRecordTitle } from "../../../../../../lib/record-title";
import {
  useConsoleQuery,
  useUrlWorkspaceId,
} from "../../../../../../lib/console";

// Each section loads only when it opens: together, and with the Widget
// preview of the Widget tab, they would make the first load of this page
// larger than the bundle size budget.
const OverviewTab = lazy(async () => ({
  default: (await import("../../../../../../components/programs/overview-tab"))
    .OverviewTab,
}));
const RulesTab = lazy(async () => ({
  default: (await import("../../../../../../components/programs/rules-tab"))
    .RulesTab,
}));
const WidgetTab = lazy(async () => ({
  default: (await import("../../../../../../components/programs/widget-tab"))
    .WidgetTab,
}));
const InstallTab = lazy(async () => ({
  default: (await import("../../../../../../components/programs/install-tab"))
    .InstallTab,
}));
const SettingsTab = lazy(async () => ({
  default: (await import("../../../../../../components/programs/settings-tab"))
    .SettingsTab,
}));

const tabs = ["overview", "rules", "widget", "tracking", "settings"] as const;
type Tab = (typeof tabs)[number];
const steps = ["rules", "widget", "tracking"] as const;
type Step = (typeof steps)[number];

const tabLabels: Record<Tab, string> = {
  overview: "Overview",
  rules: "Rules",
  widget: "Widget",
  tracking: "Tracking",
  settings: "Settings",
};
const stepTitles: Record<Step, string> = {
  rules: "Set the rewards",
  widget: "Style the Widget",
  tracking: "Set up tracking",
};

interface ProgramSearch {
  /** The section of a set-up Program. */
  tab?: Tab;
  /** A step of the first setup; the stepper shows instead of the tabs. */
  step?: Step;
}

const isTab = (value: unknown): value is Tab =>
  tabs.some((tab) => tab === value);
const isStep = (value: unknown): value is Step =>
  steps.some((step) => step === value);

export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/programs/$id",
)({
  validateSearch: (search: Record<string, unknown>): ProgramSearch => ({
    ...(isTab(search.tab) && { tab: search.tab }),
    ...(isStep(search.step) && { step: search.step }),
  }),
  component: ProgramPage,
});

/**
 * The section of one kind only: customers share a referral Program through
 * the Widget. A loyalty Program has none.
 */
const sectionKind: Partial<Record<Tab, ProgramKind>> = {
  widget: "referral",
};
const ofKind =
  (kind: ProgramKind) =>
  (section: Tab): boolean =>
    (sectionKind[section] ?? kind) === kind;
const tabsOf = (kind: ProgramKind) => tabs.filter(ofKind(kind));
const stepsOf = (kind: ProgramKind) => steps.filter(ofKind(kind));

function ProgramPage() {
  const workspaceId = useUrlWorkspaceId();
  const { projectId, id } = Route.useParams();
  const search = Route.useSearch();
  const query = useConsoleQuery("program.getById", { id }, projectId);
  const program = query.data;
  useRecordTitle(program?.name);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <div className="flex flex-1 flex-col gap-4 p-5">
        <Link
          to="/$workspaceId/$projectId/programs"
          params={{ workspaceId, projectId }}
          className="text-muted-foreground hover:text-foreground flex w-fit items-center gap-1 text-[12px]"
        >
          <ArrowLeft className="size-3.5" /> Programs
        </Link>
        {query.error && (
          <p role="alert" className="text-danger text-[13px]">
            {query.error.message}
          </p>
        )}
        {!program && !query.error && (
          <div className="space-y-3">
            <Skeleton className="h-7 w-64" />
            <Skeleton className="h-64 rounded-xl" />
          </div>
        )}
        {program &&
          (search.step ? (
            <SetupFlow
              projectId={projectId}
              program={program}
              step={search.step}
            />
          ) : (
            <Sections
              projectId={projectId}
              program={program}
              tab={search.tab ?? "overview"}
            />
          ))}
      </div>
    </div>
  );
}

function Header({
  projectId,
  program,
  actions,
}: {
  projectId: string;
  program: Program;
  actions?: ReactNode;
}) {
  return (
    <>
      <PageHeader
        title={program.name}
        badge={<EntityStatus kind="program" value={program.status} />}
        description={
          program.startDate
            ? `${kindLabels[program.kind]} program · live since ${formatDay(program.startDate)}`
            : `${kindLabels[program.kind]} program · created ${formatDay(program.createdAt)}`
        }
        actions={
          <div className="flex items-center gap-2">
            {actions}
            <DuplicateProgramButton projectId={projectId} program={program} />
            <LifecycleActions projectId={projectId} program={program} />
          </div>
        }
      />
      <LifecycleNotice program={program} />
    </>
  );
}

function TabContent({
  projectId,
  program,
  tab,
  setup = false,
}: {
  projectId: string;
  program: Program;
  tab: Tab;
  setup?: boolean;
}) {
  const props = { projectId, program };
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      {tab === "overview" ? (
        <OverviewTab key={program.id} {...props} />
      ) : tab === "rules" ? (
        <RulesTab key={program.id} {...props} startWithDraft={setup} />
      ) : tab === "widget" ? (
        <WidgetTab key={program.id} {...props} />
      ) : tab === "tracking" ? (
        <InstallTab key={program.id} {...props} />
      ) : (
        <SettingsTab key={program.id} {...props} />
      )}
    </Suspense>
  );
}

/** A set-up Program: a tab bar of links, so each section has its URL. */
function Sections({
  projectId,
  program,
  tab,
}: {
  projectId: string;
  program: Program;
  tab: Tab;
}) {
  const workspaceId = useUrlWorkspaceId();
  const available = tabsOf(program.kind);
  const active = available.includes(tab) ? tab : "overview";
  return (
    <>
      <Header projectId={projectId} program={program} />
      <nav
        aria-label="Program sections"
        className={cn(tabListClass, "max-w-full overflow-x-auto")}
      >
        {available.map((item) => (
          <Link
            key={item}
            to="/$workspaceId/$projectId/programs/$id"
            params={{ workspaceId, projectId, id: program.id }}
            search={{ tab: item }}
            aria-current={item === active ? "page" : undefined}
            className={tabTriggerClass(item === active)}
          >
            {tabLabels[item]}
          </Link>
        ))}
      </nav>
      <TabContent projectId={projectId} program={program} tab={active} />
    </>
  );
}

/**
 * The first setup of a Program, one step at a time: Rules, then the Widget
 * (referral), then Tracking.
 */
function SetupFlow({
  projectId,
  program,
  step,
}: {
  projectId: string;
  program: Program;
  step: Step;
}) {
  const navigate = Route.useNavigate();
  const flow = stepsOf(program.kind);
  const index = Math.max(flow.indexOf(step), 0);
  const current = flow[index] ?? "rules";
  const go = (search: ProgramSearch) => void navigate({ search });
  const next = flow[index + 1];
  const previous = flow[index - 1];

  return (
    <>
      <Header
        projectId={projectId}
        program={program}
        actions={
          <Button size="sm" variant="ghost" onClick={() => go({})}>
            Skip setup
          </Button>
        }
      />
      <Stepper
        value={index + 1}
        onValueChange={(value) => go({ step: flow[value - 1] ?? "rules" })}
        className="max-w-xl"
      >
        {flow.map((item, position) => (
          <StepperItem
            key={item}
            step={position + 1}
            className="not-last:flex-1"
          >
            <StepperTrigger className="gap-2 rounded-md">
              <StepperIndicator className="size-5 text-[11px]" />
              <StepperTitle className="text-[13px]">
                {stepTitles[item]}
              </StepperTitle>
            </StepperTrigger>
            {position < flow.length - 1 && (
              <StepperSeparator className="mx-3" />
            )}
          </StepperItem>
        ))}
      </Stepper>
      <TabContent projectId={projectId} program={program} tab={current} setup />
      <div className="flex items-center justify-between gap-2 border-t pt-4">
        {previous ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => go({ step: previous })}
          >
            <ArrowLeft /> Back
          </Button>
        ) : (
          <span />
        )}
        {next ? (
          <Button size="sm" onClick={() => go({ step: next })}>
            Continue <ArrowRight />
          </Button>
        ) : (
          <Button size="sm" onClick={() => go({ tab: "overview" })}>
            Finish setup
          </Button>
        )}
      </div>
    </>
  );
}
