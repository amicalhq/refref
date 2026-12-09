import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { useTable } from "@tanstack/react-table";
import { UserX } from "lucide-react";
import type { ConsoleResponse } from "@refref/api-contracts/apps/v1";
import { gridColumns } from "@refref/ui/components/columns";
import { ColumnPicker } from "@refref/ui/components/column-picker";
import { DataPanel } from "@refref/ui/components/data-panel";
import { EmptyState } from "@refref/ui/components/empty-state";
import {
  DataGrid,
  DataGridContainer,
  dataGridFeatures,
} from "@refref/ui/components/reui/data-grid/data-grid";
import { DataGridTable } from "@refref/ui/components/reui/data-grid/data-grid-table";
import { useColumnVisibility } from "@refref/ui/hooks/use-column-visibility";
import {
  formatCount,
  formatDay,
  formatTotals,
  sumByCurrency,
} from "@refref/ui/lib/format";
import { projectHref, useUrlWorkspaceId } from "../lib/console";
import {
  rewardMoney,
  totalsMoney,
  type Customer,
  type PurchaseTotals,
  type Reward,
} from "../lib/customer-rows";
import type { ReferralStage } from "../lib/referral-rows";
import { moneyText, StageStatus } from "./customer-profile-parts";

/*
 * The Referrals tab of a customer profile. It is its own chunk, so the
 * profile's first load stays inside the bundle budget.
 */

type Detail = ConsoleResponse<"participants.getById">;
type Referral = Detail["referrals"][number];

const referralColumn = gridColumns<Referral>();

export function ReferralsTab({
  projectId,
  manyPrograms,
  referrals,
  referredBy,
  shortName,
  people,
  totalsOf,
  stageOf,
  rewards,
  programName,
  nameOf,
  purchasesComplete,
}: {
  projectId: string;
  /** With one Program, the Program column repeats one name. */
  manyPrograms: boolean;
  referrals: Referral[];
  referredBy: Detail["referredBy"];
  shortName: string;
  people: Map<string, Customer>;
  /** Core's purchase totals of a referee. */
  totalsOf: (participantId: string) => PurchaseTotals | undefined;
  stageOf: (referral: Referral) => ReferralStage;
  rewards: Reward[];
  programName: (programId: string) => string;
  nameOf: (participantId: string) => string;
  purchasesComplete: boolean;
}) {
  const workspaceId = useUrlWorkspaceId();
  const columns = useMemo(
    () => [
      {
        ...referralColumn.person("referred", "Referred", (row) => ({
          id: row.refereeParticipantId,
          name: people.get(row.refereeParticipantId)?.name,
          email: people.get(row.refereeParticipantId)?.email,
          externalId: people.get(row.refereeParticipantId)?.externalId,
          kind: people.get(row.refereeParticipantId)?.kind,
          render: (
            <Link
              to={projectHref(
                workspaceId,
                projectId,
                `participants/${row.refereeParticipantId}`,
              )}
            />
          ),
        })),
        enableHiding: false,
      },
      ...(manyPrograms
        ? [
            referralColumn.program("program", "Program", (row) => ({
              name: programName(row.programId),
            })),
          ]
        : []),
      {
        ...referralColumn.status("stage", "Stage", "referral", (row) =>
          stageOf(row) === "Purchased" ? "purchased" : "signed_up",
        ),
        cell: ({ row }: { row: { original: Referral } }) => (
          <StageStatus stage={stageOf(row.original)} />
        ),
      },
      referralColumn.text(
        "revenue",
        "Revenue",
        (row) => {
          const totals = totalsOf(row.refereeParticipantId);
          const count = totals?.purchaseCount ?? 0;
          return {
            align: "end",
            primary: moneyText(
              totalsMoney(totals?.paid ?? []),
              purchasesComplete,
            ),
            secondary:
              count > 0
                ? `${formatCount(count)} ${count === 1 ? "purchase" : "purchases"}`
                : undefined,
          };
        },
        { align: "end" },
      ),
      referralColumn.text(
        "reward",
        "Their reward",
        (row) => {
          const earned = rewards.filter(
            (reward) =>
              reward.participantId === row.refereeParticipantId &&
              reward.programId === row.programId,
          );
          const money = rewardMoney(earned);
          return {
            align: "end",
            primary: money.length ? formatTotals(sumByCurrency(money)) : "-",
            secondary:
              earned.length > 0
                ? `${formatCount(earned.length)} earned`
                : "No reward yet",
          };
        },
        { align: "end" },
      ),
      referralColumn.time("when", "When", (row) => row.bindingOccurredAt),
    ],
    [
      workspaceId,
      projectId,
      manyPrograms,
      people,
      totalsOf,
      stageOf,
      rewards,
      programName,
      purchasesComplete,
    ],
  );
  const columnView = useColumnVisibility("customer.referrals");
  const table = useTable({
    features: dataGridFeatures,
    columns,
    data: referrals,
    state: { columnVisibility: columnView.columnVisibility },
    onColumnVisibilityChange: columnView.onColumnVisibilityChange,
    getRowId: (row) => row.id,
    manualPagination: true,
  });
  return (
    <div className="space-y-3">
      {referredBy && (
        <div className="bg-frame flex items-center gap-2 rounded-xl border px-3 py-2 text-[13px]">
          <span className="text-muted-foreground">Referred by</span>
          <Link
            to={projectHref(
              workspaceId,
              projectId,
              `participants/${referredBy.referrerParticipantId}`,
            )}
            className="font-medium hover:underline"
          >
            {nameOf(referredBy.referrerParticipantId)}
          </Link>
          <span className="text-muted-foreground">
            {manyPrograms && `in ${programName(referredBy.programId)} `}on{" "}
            {formatDay(referredBy.bindingOccurredAt)}
          </span>
        </div>
      )}
      {referrals.length === 0 ? (
        <EmptyState
          icon={<UserX />}
          title={`${shortName} has not referred anyone yet`}
          description="Referrals show here once someone signs up with their code or link. Share the code from the Overview."
        />
      ) : (
        <DataPanel
          title={`Who did ${shortName} refer?`}
          description={
            referrals.length >= 100
              ? "The 100 newest referrals."
              : "Every referral that names them as the referrer."
          }
          actions={
            <ColumnPicker
              table={table}
              isDefault={columnView.isDefault}
              onReset={columnView.reset}
            />
          }
        >
          <DataGrid
            table={table}
            recordCount={referrals.length}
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
        </DataPanel>
      )}
    </div>
  );
}
