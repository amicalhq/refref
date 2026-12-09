import {
  lazy,
  Suspense,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useTable } from "@tanstack/react-table";
import { UserPlus, Users } from "lucide-react";
import { displayNameOf, PersonCell } from "@refref/ui/components/cells";
import { ColumnPicker } from "@refref/ui/components/column-picker";
import { gridColumns } from "@refref/ui/components/columns";
import { DataPanel } from "@refref/ui/components/data-panel";
import { EmptyState } from "@refref/ui/components/empty-state";
import { TableSearch } from "@refref/ui/components/table-search";
import { useColumnVisibility } from "@refref/ui/hooks/use-column-visibility";
import { CountBadge, PageHeader } from "@refref/ui/components/page-header";
import {
  DataGrid,
  DataGridContainer,
  dataGridFeatures,
} from "@refref/ui/components/reui/data-grid/data-grid";
import { DataGridTable } from "@refref/ui/components/reui/data-grid/data-grid-table";
import { Button } from "@refref/ui/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@refref/ui/components/ui/tabs";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import {
  formatCount,
  formatTotals,
  sumByCurrency,
  mainCurrencyTotal,
} from "@refref/ui/lib/format";
import { ToolbarSelect } from "../../../../../../components/filter-select";
import { useHasManyPrograms } from "../../../../../../lib/program-dimension";
import {
  projectHref,
  useConsoleQuery,
  useUrlWorkspaceId,
} from "../../../../../../lib/console";
import {
  customerRows,
  lastCustomersSearch,
  moneyRank,
  useCustomerDirectory,
  useCustomerLedger,
  type CustomerRow,
} from "../../../../../../lib/customer-rows";
import {
  customerSegments,
  customerSorts,
  type CustomerSegment,
  type CustomerSort,
  type CustomersSearch,
} from "../../../../../../lib/search-values";
import { programKindLabels } from "@refref/types";

// The enroll dialog loads at the first click on its button, so its form and
// Program menu are not in the first load of the list (the bundle size
// budget).
const EnrollCustomerDialog = lazy(() =>
  import("../../../../../../components/customer-actions").then((module) => ({
    default: module.EnrollCustomerDialog,
  })),
);

const segments = customerSegments;
type Segment = CustomerSegment;
const sorts = customerSorts;
type Sort = CustomerSort;

const oneOf = <Value extends string>(
  values: readonly Value[],
  value: unknown,
): Value | undefined => values.find((item) => item === value);

export const Route = createFileRoute(
  "/_app/$workspaceId/_shell/$projectId/participants/",
)({
  validateSearch: (search: Record<string, unknown>): CustomersSearch => {
    const segment = oneOf(segments, search.segment);
    const sort = oneOf(sorts, search.sort);
    return {
      ...(typeof search.q === "string" && search.q && { q: search.q }),
      ...(segment && segment !== "all" && { segment }),
      ...(sort && { sort }),
    };
  },
  component: CustomersPage,
});

const segmentLabels: Record<Segment, string> = {
  all: "All",
  referrers: "Referrers",
  referred: "Referred",
  members: "Members",
};

/** The question each segment's table answers. */
const segmentTitles: Record<Segment, string> = {
  all: "Who matters most?",
  referrers: "Who refers the most?",
  referred: "Who joined through a referral?",
  members: "Who earns in loyalty Programs?",
};

const segmentEmpty: Record<Segment, string> = {
  all: "No customers match.",
  referrers:
    "No referrers match. A referrer shows here after their first referral.",
  referred: "No referred customers match.",
  members:
    "No loyalty members match. A member shows here after their first loyalty reward.",
};

const sortLabels: Record<Sort, string> = {
  revenue: "Revenue",
  referred: "Referred",
  newest: "Newest",
};
const sortOptions = sorts.map((item) => ({
  value: item,
  label: sortLabels[item],
}));

const column = gridColumns<CustomerRow>();

function CustomersPage() {
  const workspaceId = useUrlWorkspaceId();
  const { projectId } = Route.useParams();
  // One Program: no Programs column.
  const manyPrograms = useHasManyPrograms(projectId);
  const search = Route.useSearch();
  useEffect(() => {
    lastCustomersSearch.current = search;
  }, [search]);
  const navigate = Route.useNavigate();
  const isAdmin = useIsWorkspaceAdmin();
  // Null until the first click on "Enroll a customer": the dialog loads then.
  const [enrolling, setEnrolling] = useState<boolean | null>(null);
  const directory = useCustomerDirectory(projectId);
  const ledger = useCustomerLedger(
    projectId,
    directory.rows.map((row) => row.id),
  );

  // The search box types into local state; the URL follows it, and a new
  // URL query (for example after Back) replaces the text.
  const [text, setText] = useState(search.q ?? "");
  const [textQuery, setTextQuery] = useState(search.q);
  if (textQuery !== search.q) {
    setTextQuery(search.q);
    setText(search.q ?? "");
  }
  const needle = useDeferredValue(text.trim().toLowerCase());
  const setSearch = (next: Partial<CustomersSearch>, replace = false) =>
    void navigate({
      search: (previous) => ({ ...previous, ...next }),
      replace,
    });
  const segment = search.segment ?? "all";
  const sort =
    search.sort ?? (segment === "referrers" ? "referred" : "revenue");

  // Without the ledger, the customers still list, with unknown totals.
  const ledgerFailed = ledger.error !== null;
  const isLoading = directory.isLoading || (ledger.isLoading && !ledgerFailed);
  const error = directory.error ?? ledger.error;
  const rows =
    isLoading || directory.error
      ? []
      : customerRows(
          directory.rows,
          ledgerFailed
            ? { referrals: [], rewards: [], totals: new Map(), programs: [] }
            : ledger,
        );
  const matching = rows.filter(
    (row) =>
      !needle ||
      [
        row.customer.name,
        row.customer.email,
        row.customer.externalId,
        row.customer.id,
      ].some((value) => value?.toLowerCase().includes(needle)),
  );
  const inSegment: Record<Segment, (row: CustomerRow) => boolean> = {
    all: () => true,
    referrers: (row) => row.referred > 0,
    referred: (row) => row.customer.isReferee,
    members: (row) => row.member,
  };
  // Revenue ranks in one currency, the main one of the list, so ¥10,000
  // does not outrank $500.
  const rankCurrency = mainCurrencyTotal(
    matching.flatMap((row) => row.revenue),
  )?.currency;
  const visible = matching
    .filter(inSegment[segment])
    .sort(
      (a, b) =>
        (sort === "newest"
          ? 0
          : sort === "referred"
            ? b.referred - a.referred ||
              moneyRank(b.revenue, rankCurrency) -
                moneyRank(a.revenue, rankCurrency)
            : moneyRank(b.revenue, rankCurrency) -
                moneyRank(a.revenue, rankCurrency) ||
              b.referred - a.referred) ||
        b.customer.createdAt.getTime() - a.customer.createdAt.getTime(),
    );

  // Beyond the loaded window, the Project search finds a customer by name,
  // email, or ID. Its matches have no totals, so they list apart.
  const more = useConsoleQuery("search.global", { query: needle }, projectId, {
    enabled: needle.length >= 2 && directory.complete === false && !isLoading,
  });
  const loadedIds = new Set(rows.map((row) => row.customer.id));
  const moreMatches = (more.data?.participants ?? []).filter(
    (match) => !loadedIds.has(match.id),
  );

  const profileHref = (id: string) =>
    projectHref(workspaceId, projectId, `participants/${id}`);
  const partial = {
    referrals: ledgerFailed || !ledger.complete.referrals,
    rewards: ledgerFailed || !ledger.complete.rewards,
  };
  const columns = useMemo(
    () => [
      {
        ...column.person("person", "Customer", (row) => ({
          id: row.customer.id,
          name: row.customer.name,
          email: row.customer.email,
          externalId: row.customer.externalId,
          kind: row.customer.kind,
          render: <Link to={profileHref(row.customer.id)} />,
        })),
        enableHiding: false,
      },
      ...(manyPrograms
        ? [
            column.text("programs", "Programs", (row) => ({
              primary:
                row.programs
                  .slice(0, 2)
                  .map((program) => program.name)
                  .join(", ") || "-",
              secondary:
                row.programs.length > 2
                  ? `+${row.programs.length - 2} more`
                  : row.programs.length > 0
                    ? [...new Set(row.programs.map((p) => p.kind))]
                        .map((kind) => programKindLabels[kind])
                        .join(", ")
                    : undefined,
            })),
          ]
        : []),
      column.count("referred", "Referred", (row) => ({
        // Core counts the referrals; only a failed ledger leaves it unknown.
        value: row.referred === 0 && ledgerFailed ? null : row.referred,
        secondary:
          row.referred > 0
            ? `${formatCount(row.referredPaid)} paid`
            : undefined,
      })),
      column.text("referredBy", "Referred by", (row) =>
        row.referredBy === null
          ? { primary: "-" }
          : row.referredBy === undefined
            ? { primary: "Referred", secondary: "Referral not loaded" }
            : {
                primary: (
                  <Link
                    to={profileHref(row.referredBy.id)}
                    className="hover:underline"
                  >
                    {displayNameOf({
                      id: row.referredBy.id,
                      name: row.referredBy.customer?.name,
                      externalId: row.referredBy.customer?.externalId,
                    })}
                  </Link>
                ),
                secondary: manyPrograms
                  ? ledger.programs.find(
                      (program) => program.id === row.referredBy?.programId,
                    )?.name
                  : undefined,
              },
      ),
      column.text(
        "revenue",
        "Revenue",
        (row) => ({
          align: "end",
          strong: true,
          primary:
            row.revenue.length > 0
              ? formatTotals(sumByCurrency(row.revenue))
              : ledgerFailed
                ? "-"
                : "0",
          secondary:
            row.purchases > 0
              ? `${formatCount(row.purchases)} ${row.purchases === 1 ? "purchase" : "purchases"}`
              : undefined,
        }),
        { align: "end" },
      ),
      column.text(
        "rewards",
        "Rewards",
        (row) => ({
          align: "end",
          primary:
            row.rewards.length > 0
              ? formatTotals(sumByCurrency(row.rewards))
              : row.rewardCount > 0
                ? "Non-cash"
                : partial.rewards
                  ? "-"
                  : "0",
          secondary:
            row.rewardCount > 0
              ? `${formatCount(row.rewardCount)} earned`
              : undefined,
        }),
        { align: "end" },
      ),
      column.time("joined", "Joined", (row) => row.customer.createdAt),
    ],
    // The cells read the flags and Programs of this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      projectId,
      manyPrograms,
      ledger.programs,
      partial.referrals,
      ledgerFailed,
      partial.rewards,
    ],
  );
  const columnView = useColumnVisibility("customers");
  const table = useTable({
    features: dataGridFeatures,
    columns,
    data: visible,
    state: { columnVisibility: columnView.columnVisibility },
    onColumnVisibilityChange: columnView.onColumnVisibilityChange,
    getRowId: (row) => row.customer.id,
    manualPagination: true,
  });

  const count = (key: Segment) => matching.filter(inSegment[key]).length;
  const loadedCount = `${formatCount(rows.length)}${directory.complete ? "" : "+"}`;
  const anyPartial = partial.referrals || partial.rewards;
  const enrollButton = (
    <>
      <Button size="sm" className="h-7" onClick={() => setEnrolling(true)}>
        <UserPlus />
        Enroll a customer
      </Button>
      {enrolling !== null && (
        <Suspense fallback={null}>
          <EnrollCustomerDialog
            projectId={projectId}
            programs={ledger.programs}
            open={enrolling}
            onOpenChange={setEnrolling}
            onEnrolled={(id) => void navigate({ to: profileHref(id) })}
          />
        </Suspense>
      )}
    </>
  );

  if (!isLoading && !directory.error && directory.complete && rows.length === 0)
    return (
      <div className="flex-1 space-y-3 overflow-auto p-5">
        <PageHeader
          title="Customers"
          description="Who is in your programs, and who brings the most."
        />
        <EmptyState
          icon={<Users />}
          title="No customers yet"
          description="Customers appear when your server sends an event or a user opens the Widget."
          action={
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={isAdmin ? "outline" : "default"}
                render={
                  <Link
                    to={projectHref(workspaceId, projectId, "developers")}
                  />
                }
                nativeButton={false}
              >
                Go to Developers
              </Button>
              {isAdmin && enrollButton}
            </div>
          }
        />
      </div>
    );

  return (
    <div className="flex-1 space-y-3 overflow-auto p-5">
      <PageHeader
        title="Customers"
        badge={!isLoading && <CountBadge>{loadedCount} customers</CountBadge>}
        description="Who is in your programs, and who brings the most."
        actions={isAdmin && enrollButton}
      />

      <DataPanel
        title={segmentTitles[segment]}
        description={
          ledgerFailed
            ? "The totals did not load."
            : anyPartial
              ? "Referral and purchase totals are complete. Programs, referrers, and rewards come from the newest loaded referrals and rewards."
              : "Programs and totals come from each customer's referrals, purchases, and rewards."
        }
        actions={
          <ToolbarSelect
            label="Sort by"
            prefix="Sort:"
            value={sort}
            options={sortOptions}
            onChange={(value) => setSearch({ sort: oneOf(sorts, value) })}
          />
        }
        toolbarEnd={
          <ColumnPicker
            table={table}
            isDefault={columnView.isDefault}
            onReset={columnView.reset}
          />
        }
        toolbar={
          <>
            <TableSearch
              label="Search customers"
              placeholder="Search name, email, or ID"
              value={text}
              onChange={(value) => {
                setText(value);
                setTextQuery(value || undefined);
                setSearch({ q: value || undefined }, true);
              }}
            />
            <Tabs
              value={segment}
              onValueChange={(value) =>
                setSearch({
                  segment: value === "all" ? undefined : oneOf(segments, value),
                  sort: undefined,
                })
              }
            >
              <TabsList aria-label="Segment">
                {segments.map((key) => (
                  <TabsTrigger
                    key={key}
                    value={key}
                    className="h-7 px-2 text-[13px]"
                    title={
                      key === "members"
                        ? "Customers with a loyalty reward in the loaded rewards"
                        : undefined
                    }
                  >
                    {segmentLabels[key]}
                    {!isLoading && (
                      <span className="text-muted-foreground text-[11px] font-normal tabular-nums">
                        {formatCount(count(key))}
                      </span>
                    )}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </>
        }
      >
        {error && (
          <p role="alert" className="text-danger p-3 text-[13px]">
            {error.message}
          </p>
        )}
        <DataGrid
          table={table}
          recordCount={visible.length}
          isLoading={isLoading}
          loadingMessage="Loading customers…"
          emptyMessage={
            needle
              ? `No loaded customer matches "${text.trim()}".`
              : segmentEmpty[segment]
          }
          onRowClick={(row) =>
            void navigate({ to: profileHref(row.customer.id) })
          }
          tableLayout={{
            width: "auto",
            headerBorder: true,
            headerSticky: true,
            rowBorder: true,
          }}
          tableClassNames={{ base: "text-[13px]" }}
        >
          <DataGridContainer>
            <DataGridTable />
          </DataGridContainer>
        </DataGrid>
        {moreMatches.length > 0 && (
          <div className="border-t">
            <div className="text-muted-foreground px-3 pt-2 text-[11px]">
              More matches in this Project
            </div>
            <ul className="divide-y">
              {moreMatches.map((match) => (
                <li key={match.id} className="px-3 py-2 text-[13px]">
                  <PersonCell
                    id={match.id}
                    name={match.name}
                    email={match.email}
                    externalId={match.externalId}
                    kind={match.kind}
                    render={<Link to={profileHref(match.id)} />}
                  />
                </li>
              ))}
            </ul>
          </div>
        )}
      </DataPanel>
      {!isLoading && !directory.complete && (
        <p className="text-muted-foreground text-[12px]">
          Showing the {formatCount(rows.length)} newest customers. Search finds
          anyone in this Project.
        </p>
      )}
    </div>
  );
}
