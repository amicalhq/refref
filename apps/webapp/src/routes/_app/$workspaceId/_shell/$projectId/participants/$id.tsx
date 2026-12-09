import {
  lazy,
  Suspense,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  Banknote,
  Check,
  Copy,
  Gift,
  MoreHorizontal,
  ShoppingBag,
  UserPlus,
} from "lucide-react";
import type { ConsoleResponse } from "@refref/api-contracts/apps/v1";
import { ActivityItem } from "@refref/ui/components/activity-item";
import {
  CodeCell,
  displayNameOf,
  initialsOf,
  ProgramCell,
} from "@refref/ui/components/cells";
import { EntityStatus } from "@refref/ui/components/entity-status";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";
import type { StatusTone } from "@refref/ui/components/status-badge";
import { Button } from "@refref/ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@refref/ui/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@refref/ui/components/ui/tabs";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { formatCount, formatDay, formatMinor } from "@refref/ui/lib/format";
import { cn } from "@refref/ui/lib/utils";
import { PageSkeleton } from "@refref/ui/components/page-states";
import type * as CustomerActions from "../../../../../../components/customer-actions";
import {
  refCodeUrl,
  useVanityLinkUrl,
} from "../../../../../../components/record-links";
import { useRecordTitle } from "../../../../../../lib/record-title";
import { nonCashLabel } from "../../../../../../lib/reward-rows";
import { moneyText } from "../../../../../../components/customer-profile-parts";
import {
  projectHref,
  useConsoleQuery,
  useUrlWorkspaceId,
} from "../../../../../../lib/console";
import {
  lastCustomersSearch,
  rewardMoney,
  totalsMoney,
  useCustomerDirectory,
  usePurchaseTotals,
  useRewardWindow,
  type Program,
  type Purchase,
  type Reward,
} from "../../../../../../lib/customer-rows";
import type { ReferralStage } from "../../../../../../lib/referral-rows";

const tabs = ["overview", "referrals", "rewards", "activity"] as const;

// The Referrals and Rewards tabs load when they open.
const ReferralsTab = lazy(() =>
  import("../../../../../../components/customer-referrals-tab").then(
    (module) => ({ default: module.ReferralsTab }),
  ),
);
const RewardsTab = lazy(() =>
  import("../../../../../../components/customer-rewards-tab").then(
    (module) => ({ default: module.RewardsTab }),
  ),
);
type Tab = (typeof tabs)[number];
// Why an event got its decision loads when an operator opens it.
const EventDecision = lazy(() =>
  import("../../../../../../components/event-decision").then((module) => ({
    default: module.EventDecision,
  })),
);

// The customer actions load on first use, so the profile's first load stays
// inside the bundle budget.
const loadActions = () =>
  import("../../../../../../components/customer-actions");
const LazyEnrollById = lazy(() =>
  loadActions().then((m) => ({ default: m.EnrollByIdDialog })),
);
const LazyCreateCode = lazy(() =>
  loadActions().then((m) => ({ default: m.CreateCodeDialog })),
);
const LazyEndEnrollment = lazy(() =>
  loadActions().then((m) => ({ default: m.EndEnrollmentButton })),
);
const EnrollByIdDialog = (
  props: ComponentProps<typeof CustomerActions.EnrollByIdDialog>,
) => (
  <Suspense fallback={null}>
    <LazyEnrollById {...props} />
  </Suspense>
);
const CreateCodeDialog = (
  props: ComponentProps<typeof CustomerActions.CreateCodeDialog>,
) => (
  <Suspense fallback={null}>
    <LazyCreateCode {...props} />
  </Suspense>
);
const EndEnrollmentButton = (
  props: ComponentProps<typeof CustomerActions.EndEnrollmentButton>,
) => (
  <Suspense fallback={null}>
    <LazyEndEnrollment {...props} />
  </Suspense>
);

export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/participants/$id",
)({
  validateSearch: (search: Record<string, unknown>): { tab?: Tab } => {
    const tab = tabs.find((item) => item === search.tab);
    return tab && tab !== "overview" ? { tab } : {};
  },
  component: CustomerPage,
});

type Detail = ConsoleResponse<"participants.getById">;
type Referral = Detail["referrals"][number];

function CustomerPage() {
  const workspaceId = useUrlWorkspaceId();
  const { projectId, id } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const tab = search.tab ?? "overview";
  const isAdmin = useIsWorkspaceAdmin() === true;
  const detail = useConsoleQuery("participants.getById", { id }, projectId);
  useRecordTitle(
    detail.data ? displayNameOf(detail.data.participant) : undefined,
  );
  const directory = useCustomerDirectory(projectId);
  const rewardWindow = useRewardWindow(projectId);
  // The newest Purchases name the amount of a purchase in the timeline.
  const purchases = useConsoleQuery(
    "events.purchases",
    { offset: 0 },
    projectId,
  );
  const programs = useConsoleQuery("program.getAll", {}, projectId);
  // The totals of the customer and of each referee it referred.
  // After the detail, so the first request already names the referees.
  const purchaseTotals = usePurchaseTotals(
    projectId,
    detail.data
      ? [id, ...detail.data.referrals.map((r) => r.refereeParticipantId)]
      : [],
  );

  if (detail.isPending) return <PageSkeleton />;
  if (detail.error) throw detail.error;
  const data = detail.data;
  const customer = data.participant;
  const people = new Map(directory.rows.map((row) => [row.id, row]));
  const programById = new Map((programs.data ?? []).map((p) => [p.id, p]));
  const programName = (programId: string) =>
    programById.get(programId)?.name ?? "Program";
  const nameOf = (participantId: string) =>
    displayNameOf({
      id: participantId,
      name: people.get(participantId)?.name,
      externalId: people.get(participantId)?.externalId,
    });
  const name = displayNameOf(customer);
  const shortName =
    customer.kind === "individual" && customer.name
      ? (customer.name.split(/\s+/)[0] ?? name)
      : name;

  const allPurchases = purchases.data ?? [];
  const purchasesComplete =
    !purchaseTotals.isLoading && purchaseTotals.error === null;
  const totalsOf = (participantId: string) =>
    purchaseTotals.totals.get(participantId);
  const own = totalsOf(customer.id);
  const referralCount = own?.referralCount ?? data.referrals.length;
  // Until the totals load, a referral's stage is not known.
  const stageOf = (referral: Referral): ReferralStage =>
    !purchasesComplete
      ? "Signed up or later"
      : (totalsOf(referral.refereeParticipantId)?.purchaseCount ?? 0) > 0
        ? "Purchased"
        : "Signed up";
  const rewards = rewardWindow.rows.filter(
    (reward) => reward.beneficiaryParticipantId === customer.id,
  );
  const voided = rewards.filter((reward) => reward.void !== null).length;
  const rewardsComplete = rewardWindow.complete;
  const openProgramIds = new Set(
    data.enrollments.filter((e) => e.endsAt === null).map((e) => e.programId),
  );
  const enrollable = (programs.data ?? []).filter(
    (program) => !openProgramIds.has(program.id),
  );
  const codeable = (programs.data ?? []).filter(
    (program) =>
      program.kind === "referral" &&
      !data.refCodes.some((code) => code.programId === program.id),
  );
  const timeline = timelineOf({
    data,
    rewards,
    purchases: allPurchases,
    nameOf,
    programName,
    manyPrograms: programById.size > 1,
  });
  const setTab = (next: Tab) =>
    void navigate({
      search: { tab: next === "overview" ? undefined : next },
      replace: true,
    });

  const enrollAction = isAdmin && (
    <EnrollByIdDialog
      projectId={projectId}
      participantId={customer.id}
      programs={enrollable}
      trigger={
        <Button size="sm" className="h-7">
          <UserPlus /> Enroll in a Program
        </Button>
      }
    />
  );
  const codeAction = isAdmin && codeable.length > 0 && (
    <CreateCodeDialog
      projectId={projectId}
      participantId={customer.id}
      programs={codeable}
      trigger={
        <Button size="sm" variant="ghost" className="h-7">
          Create a code
        </Button>
      }
    />
  );

  return (
    <div className="flex-1 space-y-3 overflow-auto p-5">
      <Link
        to="/$workspaceId/$projectId/participants"
        params={{ workspaceId, projectId }}
        search={lastCustomersSearch.current}
        className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-[12px]"
      >
        <ArrowLeft className="size-3.5" /> Customers
      </Link>

      <header className="flex flex-wrap items-center gap-3">
        <span
          aria-hidden
          className={cn(
            "grid size-11 shrink-0 place-items-center text-[13px] font-semibold",
            "bg-muted",
            customer.kind === "group" ? "rounded-lg" : "rounded-full",
          )}
        >
          {initialsOf(name)}
        </span>
        <div className="mr-auto min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="font-heading truncate text-xl font-semibold tracking-tight">
              {name}
            </h1>
            {customer.kind === "group" && <Tag>Company</Tag>}
          </div>
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-[13px]">
            {customer.email && <span>{customer.email}</span>}
            {customer.email && <Dot />}
            <CopyValue label="external ID" value={customer.externalId} />
            <Dot />
            <span title={customer.createdAt.toLocaleString()}>
              Customer since {formatDay(customer.createdAt)}
            </span>
            {data.referredBy && (
              <>
                <Dot />
                <span>
                  Referred by{" "}
                  <Link
                    to={projectHref(
                      workspaceId,
                      projectId,
                      `participants/${data.referredBy.referrerParticipantId}`,
                    )}
                    className="text-foreground hover:underline"
                  >
                    {nameOf(data.referredBy.referrerParticipantId)}
                  </Link>
                </span>
              </>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {enrollAction}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-label="More actions"
                />
              }
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem
                onClick={() => void navigator.clipboard.writeText(customer.id)}
              >
                <Copy /> Copy customer ID
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() =>
                  void navigator.clipboard.writeText(customer.externalId)
                }
              >
                <Copy /> Copy external ID
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                render={
                  <Link
                    to="/$workspaceId/$projectId/referrers/$id"
                    params={{ workspaceId, projectId, id: customer.id }}
                  />
                }
              >
                Vanity links and Program actions
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <SummaryStrip
        items={[
          {
            id: "referred",
            label: "Referred",
            icon: <UserPlus />,
            accent: "chart-1",
            value: formatCount(referralCount),
            detail:
              referralCount === 0
                ? "No referrals yet"
                : purchasesComplete
                  ? `${formatCount(own?.paidReferralCount ?? 0)} purchased`
                  : purchaseTotals.error
                    ? "Purchases did not load"
                    : "Loading purchases",
          },
          {
            id: "brought",
            label: "Revenue brought",
            icon: <Banknote />,
            accent: "chart-3",
            value: moneyText(
              totalsMoney(own?.referredPaid ?? []),
              purchasesComplete,
            ),
            detail: "Paid by people they referred",
          },
          {
            id: "rewards",
            label: "Rewards",
            icon: <Gift />,
            accent: "chart-4",
            value: moneyText(rewardMoney(rewards), rewardsComplete),
            detail: `${formatCount(rewards.length - voided)} earned · ${formatCount(voided)} voided${rewardsComplete ? "" : ", from the newest loaded rewards"}`,
          },
          {
            id: "own",
            label: "Their own revenue",
            icon: <ShoppingBag />,
            accent: "chart-2",
            value: moneyText(totalsMoney(own?.paid ?? []), purchasesComplete),
            detail: `${formatCount(own?.purchaseCount ?? 0)} ${own?.purchaseCount === 1 ? "purchase" : "purchases"}`,
          },
        ]}
      />

      <Tabs value={tab} onValueChange={(value: Tab) => setTab(value)}>
        <TabsList aria-label="Customer sections">
          {(
            [
              ["overview", "Overview", undefined, false],
              [
                "referrals",
                "Referrals",
                data.referrals.length,
                referralCount > data.referrals.length,
              ],
              ["rewards", "Rewards", rewards.length, !rewardsComplete],
              ["activity", "Activity", timeline.length, false],
            ] as const
          ).map(([value, label, count, more]) => (
            <TabsTrigger key={value} value={value} className="px-2 text-[13px]">
              {label}
              {count !== undefined && (
                <span className="text-muted-foreground text-[11px] font-normal tabular-nums">
                  {formatCount(count)}
                  {more && "+"}
                </span>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {tab === "overview" && (
        <>
          <div className="grid grid-cols-1 items-stretch gap-3 xl:grid-cols-3">
            <Card
              className="xl:col-span-2"
              title={`Which Programs is ${shortName} in?`}
              description="Enrollments, newest first. A customer can be in several Programs."
            >
              <Memberships
                projectId={projectId}
                enrollments={data.enrollments}
                program={(programId) => programById.get(programId)}
                canEnd={isAdmin}
              />
            </Card>
            <Card
              title={`How does ${shortName} share?`}
              description="One code per referral Program, with its links"
              footer={codeAction}
            >
              <ShareList
                projectId={projectId}
                refCodes={data.refCodes}
                links={data.links}
                programName={programName}
                manyPrograms={programById.size > 1}
              />
            </Card>
          </div>
        </>
      )}

      {tab === "referrals" && (
        <Suspense fallback={null}>
          <ReferralsTab
            projectId={projectId}
            manyPrograms={programById.size > 1}
            referrals={data.referrals}
            referredBy={data.referredBy}
            shortName={shortName}
            people={people}
            totalsOf={totalsOf}
            stageOf={stageOf}
            rewards={rewards}
            programName={programName}
            nameOf={nameOf}
            purchasesComplete={purchasesComplete}
          />
        </Suspense>
      )}

      {tab === "rewards" && (
        <Suspense fallback={null}>
          <RewardsTab
            manyPrograms={programById.size > 1}
            rewards={rewards}
            shortName={shortName}
            program={(programId) => programById.get(programId)}
            nameOf={nameOf}
            complete={rewardsComplete}
            isLoading={rewardWindow.isLoading}
          />
        </Suspense>
      )}

      {tab === "activity" && (
        <Card
          title={`What has ${shortName} done?`}
          description="Newest first: their events, referrals, rewards, codes, and enrollments"
        >
          <Timeline
            items={timeline}
            className="max-h-[36rem]"
            projectId={projectId}
            nameOf={nameOf}
          />
          <p className="text-muted-foreground border-t px-3 py-2 text-[11px]">
            Shows the 100 newest events and referrals. Link visits are not in
            the timeline yet.
          </p>
        </Card>
      )}
    </div>
  );
}

function Tag({ children }: { children: ReactNode }) {
  return (
    <span className="text-muted-foreground rounded border px-1.5 text-[11px]">
      {children}
    </span>
  );
}

const Dot = () => (
  <span aria-hidden className="text-muted-foreground/60">
    ·
  </span>
);

/** A monospace value with a copy button. */
function CopyValue({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className="inline-flex items-center gap-1">
      <span className="font-mono text-xs">{value}</span>
      <button
        type="button"
        aria-label={`Copy ${label}`}
        onClick={() =>
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          })
        }
        className="hover:text-foreground grid size-5 place-items-center rounded"
      >
        {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
      </button>
    </span>
  );
}

/** A card: a question as the title, the content, and actions at the bottom. */
function Card({
  title,
  description,
  footer,
  children,
  className,
}: {
  title: string;
  description?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Frame spacing="sm" className={cn("h-full", className)}>
      <FrameHeader className="min-w-0">
        <FrameTitle className="text-[13px] font-medium">{title}</FrameTitle>
        {description && (
          <FrameDescription className="truncate text-[11px]">
            {description}
          </FrameDescription>
        )}
      </FrameHeader>
      <FramePanel className="flex min-h-0 flex-col p-0">
        <div className="min-h-0 flex-1">{children}</div>
        {footer && (
          <div className="mt-auto flex items-center justify-end gap-2 border-t px-3 py-2">
            {footer}
          </div>
        )}
      </FramePanel>
    </Frame>
  );
}

const accentTile = {
  "chart-1": "bg-chart-1/15 text-chart-1",
  "chart-2": "bg-chart-2/15 text-chart-2",
  "chart-3": "bg-chart-3/15 text-chart-3",
  "chart-4": "bg-chart-4/15 text-chart-4",
} as const;

/**
 * The summary of a profile as one joined strip, like the KPI strip, with a
 * detail line in place of the period change: a person has no period.
 */
function SummaryStrip({
  items,
}: {
  items: {
    id: string;
    label: string;
    icon: ReactNode;
    accent: keyof typeof accentTile;
    value: string;
    detail: string;
  }[];
}) {
  return (
    <div className="bg-frame grid gap-1 rounded-xl border p-1 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((item) => (
        <div
          key={item.id}
          className="bg-card flex items-center gap-3 rounded-lg border p-3 shadow-xs"
        >
          <span
            className={cn(
              "grid size-9 shrink-0 place-items-center rounded-lg [&_svg]:size-4",
              accentTile[item.accent],
            )}
          >
            {item.icon}
          </span>
          <div className="min-w-0 leading-tight">
            <div className="text-muted-foreground truncate text-[12px]">
              {item.label}
            </div>
            <div className="font-heading truncate text-[22px] font-semibold tabular-nums">
              {item.value}
            </div>
            <div className="text-muted-foreground truncate text-[11px]">
              {item.detail}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** The enrollments of a customer: Program, status, since, and until. */
function Memberships({
  projectId,
  enrollments,
  program,
  canEnd,
}: {
  projectId: string;
  enrollments: Detail["enrollments"];
  program: (programId: string) => Program | undefined;
  canEnd: boolean;
}) {
  const workspaceId = useUrlWorkspaceId();
  if (enrollments.length === 0)
    return (
      <p className="text-muted-foreground p-3 text-[13px]">
        Not in any Program. Enroll them to give them a code and let them earn.
      </p>
    );
  return (
    <div className="h-[13.5rem] overflow-y-auto">
      <table className="w-full text-[13px]">
        <thead className="text-muted-foreground bg-card sticky top-0 text-left text-[11px]">
          <tr className="border-b">
            <th className="px-3 py-1.5 font-medium">Program</th>
            <th className="px-3 py-1.5 font-medium">Status</th>
            <th className="px-3 py-1.5 text-right font-medium">Since</th>
            <th className="px-3 py-1.5 text-right font-medium">Ends</th>
            {canEnd && (
              <th className="w-14 px-3 py-1.5">
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y">
          {enrollments.map((enrollment) => {
            const item = program(enrollment.programId);
            return (
              <tr key={enrollment.id} className="h-11">
                <td className="px-3">
                  <ProgramCell
                    name={item?.name ?? "Program"}
                    kind={item?.kind}
                    render={
                      <Link
                        to={projectHref(
                          workspaceId,
                          projectId,
                          `programs/${enrollment.programId}`,
                        )}
                        className="hover:underline"
                      />
                    }
                  />
                </td>
                <td className="px-3">
                  <EntityStatus
                    kind="enrollment"
                    value={enrollment.endsAt ? "ended" : "active"}
                  />
                </td>
                <td className="px-3 text-right tabular-nums">
                  {formatDay(enrollment.startsAt)}
                </td>
                <td className="text-muted-foreground px-3 text-right tabular-nums">
                  {enrollment.endsAt ? formatDay(enrollment.endsAt) : "-"}
                </td>
                {canEnd && (
                  <td className="px-2 text-right">
                    {!enrollment.endsAt && (
                      <EndEnrollmentButton
                        projectId={projectId}
                        enrollmentId={enrollment.id}
                        programName={item?.name ?? "this Program"}
                      />
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The referral codes of a customer, one per referral Program, and links. */
function ShareList({
  projectId,
  refCodes,
  links,
  programName,
  manyPrograms,
}: {
  projectId: string;
  refCodes: Detail["refCodes"];
  links: Detail["links"];
  programName: (programId: string) => string;
  manyPrograms: boolean;
}) {
  const vanityLinkUrl = useVanityLinkUrl(projectId);
  if (refCodes.length === 0)
    return (
      <p className="text-muted-foreground p-3 text-[13px]">
        No code yet. A code gives them a share link for a referral Program.
      </p>
    );
  return (
    <ul className="max-h-[13.5rem] divide-y overflow-y-auto">
      {refCodes.map((code) => (
        <li key={code.id} className="space-y-1 px-3 py-2 text-[13px]">
          <div className="flex items-center justify-between gap-2">
            <CodeCell
              value={code.code}
              secondary={manyPrograms ? programName(code.programId) : undefined}
            />
          </div>
          <ShareUrl url={refCodeUrl(code.code)} />
          {links
            .filter((link) => link.refCodeId === code.id)
            .map((link) => (
              <ShareUrl key={link.id} url={vanityLinkUrl(link.slug)} />
            ))}
        </li>
      ))}
    </ul>
  );
}

/** A share URL in monospace, opening in a new tab, with a copy button. */
function ShareUrl({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="group/url flex min-w-0 items-center gap-1">
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="text-muted-foreground hover:text-foreground truncate font-mono text-[11px]"
      >
        {url}
      </a>
      <button
        type="button"
        aria-label={`Copy ${url}`}
        onClick={() =>
          void navigator.clipboard.writeText(url).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          })
        }
        className="text-muted-foreground hover:text-foreground grid size-5 shrink-0 place-items-center rounded opacity-0 group-hover/url:opacity-100 focus-visible:opacity-100"
      >
        {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
      </button>
    </div>
  );
}

interface TimelineItem {
  id: string;
  at: Date;
  tone: StatusTone;
  text: ReactNode;
  /** What the item is: Event, Referral, Reward, Code, Link, Enrollment. */
  source: string;
  /** The ID that the source names, such as the source event ID. */
  sourceId?: string;
  status?: ReactNode;
  /** An Event's ID: the item can show why the Event got its decision. */
  eventId?: string;
}

/** The events, referrals, rewards, codes, and enrollments of a customer. */
function timelineOf({
  data,
  rewards,
  purchases,
  nameOf,
  programName,
  manyPrograms,
}: {
  data: Detail;
  rewards: Reward[];
  purchases: Purchase[];
  nameOf: (id: string) => string;
  programName: (id: string) => string;
  /** With one Program, sentences leave out its name. */
  manyPrograms: boolean;
}): TimelineItem[] {
  const inProgram = (id: string) =>
    manyPrograms ? ` in ${programName(id)}` : "";
  const customerId = data.participant.id;
  const items: TimelineItem[] = [];
  for (const event of data.events) {
    const purchase = purchases.find((p) => p.eventId === event.id);
    const verb =
      event.type === "signup"
        ? "Signed up"
        : event.type === "purchase"
          ? purchase
            ? `Purchased ${formatMinor(purchase.paidAmountMinor, purchase.currency, purchase.currencyExponent)}`
            : "Purchased"
          : `Sent ${event.type.replace(/^custom_/, "")}`;
    const actor =
      event.actorParticipantId && event.actorParticipantId !== customerId
        ? ` (by ${nameOf(event.actorParticipantId)})`
        : "";
    items.push({
      id: `event-${event.id}`,
      eventId: event.id,
      at: event.occurredAt,
      tone: event.type === "purchase" ? "success" : "neutral",
      text: `${verb}${actor}`,
      source: "Event",
      sourceId: event.sourceEventId,
      status: (
        <EntityStatus
          kind="event"
          value={
            event.processingState === "complete"
              ? "processed"
              : event.processingReason === "processing_error"
                ? "retrying"
                : "pending"
          }
        />
      ),
    });
  }
  if (data.referredBy)
    items.push({
      id: `referred-by-${data.referredBy.id}`,
      at: data.referredBy.bindingOccurredAt,
      tone: "neutral",
      text: `Referred by ${nameOf(data.referredBy.referrerParticipantId)}${inProgram(data.referredBy.programId)}`,
      source: "Referral",
    });
  for (const referral of data.referrals)
    items.push({
      id: `referral-${referral.id}`,
      at: referral.bindingOccurredAt,
      tone: "neutral",
      text: `Referred ${nameOf(referral.refereeParticipantId)}${inProgram(referral.programId)}`,
      source: "Referral",
    });
  for (const reward of rewards) {
    const amount =
      reward.amountMinor !== null && reward.currency
        ? formatMinor(
            reward.amountMinor,
            reward.currency,
            reward.currencyExponent ?? 2,
          )
        : nonCashLabel(reward);
    items.push({
      id: `reward-${reward.id}`,
      at: reward.createdAt,
      tone: "success",
      text: `Earned ${amount}${inProgram(reward.programId)}`,
      source: "Reward",
    });
    if (reward.void)
      items.push({
        id: `void-${reward.id}`,
        at: reward.void.voidedAt,
        tone: "muted",
        text: `Reward of ${amount} voided: ${reward.void.reason}`,
        source: "Reward",
      });
  }
  for (const enrollment of data.enrollments) {
    items.push({
      id: `enrolled-${enrollment.id}`,
      at: enrollment.startsAt,
      tone: "neutral",
      text: `Enrolled${inProgram(enrollment.programId)}`,
      source: "Enrollment",
    });
    if (enrollment.endsAt)
      items.push({
        id: `ended-${enrollment.id}`,
        at: enrollment.endsAt,
        tone: "muted",
        text: manyPrograms
          ? `Enrollment in ${programName(enrollment.programId)} ended`
          : "Enrollment ended",
        source: "Enrollment",
      });
  }
  for (const code of data.refCodes)
    items.push({
      id: `code-${code.id}`,
      at: code.createdAt,
      tone: "neutral",
      text: `Got the code ${code.code}${manyPrograms ? ` for ${programName(code.programId)}` : ""}`,
      source: "Code",
    });
  for (const link of data.links)
    items.push({
      id: `link-${link.id}`,
      at: link.createdAt,
      tone: "neutral",
      text: `Got the link /${link.slug}`,
      source: "Link",
    });
  return items.sort((a, b) => b.at.getTime() - a.at.getTime());
}

function Timeline({
  items,
  className,
  projectId,
  nameOf,
}: {
  items: TimelineItem[];
  className?: string;
  /** With a Project, an Event item can show why it got its decision. */
  projectId?: string;
  nameOf?: (participantId: string) => string;
}) {
  if (items.length === 0)
    return (
      <p className="text-muted-foreground p-3 text-[13px]">
        Nothing yet. Events from your server and the Widget show here.
      </p>
    );
  return (
    <ul className={cn("divide-y overflow-y-auto px-3", className)}>
      {items.map((item) => (
        <TimelineRow
          key={item.id}
          item={item}
          projectId={projectId}
          nameOf={nameOf}
        />
      ))}
    </ul>
  );
}

function TimelineRow({
  item,
  projectId,
  nameOf,
}: {
  item: TimelineItem;
  projectId?: string;
  nameOf?: (participantId: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const eventId = projectId === undefined ? undefined : item.eventId;
  return (
    <ActivityItem tone={item.tone} at={item.at}>
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate">{item.text}</span>
        {item.status}
        {eventId !== undefined && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className="text-muted-foreground hover:text-foreground shrink-0 text-[11px] underline-offset-2 hover:underline"
          >
            {open ? "Hide why" : "Why?"}
          </button>
        )}
        <span
          title={item.sourceId}
          className="text-muted-foreground ml-auto shrink-0 rounded border px-1 text-[10px]"
        >
          {item.source}
        </span>
      </span>
      {open && projectId !== undefined && eventId !== undefined && (
        <div className="pt-2">
          <Suspense fallback={null}>
            <EventDecision
              projectId={projectId}
              eventId={eventId}
              nameOf={nameOf}
            />
          </Suspense>
        </div>
      )}
    </ActivityItem>
  );
}
