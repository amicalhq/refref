import { useMemo } from "react";
import { useTable } from "@tanstack/react-table";
import { Gift } from "lucide-react";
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
import { formatMinor } from "@refref/ui/lib/format";
import { cn } from "@refref/ui/lib/utils";
import type { Program, Reward } from "../lib/customer-rows";
import { benefitLabel, nonCashLabel } from "../lib/reward-rows";

/*
 * The Rewards tab of a customer profile. It is its own chunk, so the
 * profile's first load stays inside the bundle budget.
 */

const roleLabel = {
  referrer: "Referrer",
  referee: "Referred",
  subject: "Member",
} as const;

const rewardColumn = gridColumns<Reward>();

export function RewardsTab({
  manyPrograms,
  rewards,
  shortName,
  program,
  nameOf,
  complete,
  isLoading,
}: {
  manyPrograms: boolean;
  rewards: Reward[];
  shortName: string;
  program: (programId: string) => Program | undefined;
  nameOf: (participantId: string) => string;
  complete: boolean;
  isLoading: boolean;
}) {
  const columns = useMemo(
    () => [
      {
        ...rewardColumn.text("for", "For", (row) => ({
          primary:
            row.beneficiaryRole === "referrer"
              ? `${nameOf(row.participantId)}'s ${row.purchaseId ? "purchase" : "signup"}`
              : row.purchaseId
                ? "Their purchase"
                : row.beneficiaryRole === "referee"
                  ? "Joining through a referral"
                  : "Their activity",
          secondary: roleLabel[row.beneficiaryRole],
        })),
        enableHiding: false,
      },
      ...(manyPrograms
        ? [
            rewardColumn.program("program", "Program", (row) => ({
              name: program(row.programId)?.name ?? "Program",
              kind: program(row.programId)?.kind,
            })),
          ]
        : []),
      rewardColumn.text(
        "reward",
        "Reward",
        (row) => ({
          align: "end",
          primary: (
            <span
              className={cn(
                "tabular-nums",
                row.void && "text-muted-foreground line-through",
              )}
            >
              {row.amountMinor !== null && row.currency
                ? formatMinor(
                    row.amountMinor,
                    row.currency,
                    row.currencyExponent ?? 2,
                  )
                : nonCashLabel(row)}
            </span>
          ),
          secondary: row.void
            ? `Voided: ${row.void.reason}`
            : benefitLabel(row.benefitKind),
        }),
        { align: "end" },
      ),
      rewardColumn.time("earned", "Earned", (row) => row.createdAt),
    ],
    [manyPrograms, program, nameOf],
  );
  const columnView = useColumnVisibility("customer.rewards");
  const table = useTable({
    features: dataGridFeatures,
    columns,
    data: rewards,
    state: { columnVisibility: columnView.columnVisibility },
    onColumnVisibilityChange: columnView.onColumnVisibilityChange,
    getRowId: (row) => row.id,
    manualPagination: true,
  });
  if (!isLoading && rewards.length === 0)
    return (
      <EmptyState
        icon={<Gift />}
        title={`${shortName} has no rewards${complete ? "" : " in the loaded rewards"}`}
        description="Rewards show here when this customer meets a reward rule. Set rules in Programs."
      />
    );
  return (
    <DataPanel
      title={`What did ${shortName} earn?`}
      description={
        complete
          ? "Every reward that credits them, voids included."
          : "Rewards that credit them, from the newest loaded rewards."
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
        recordCount={rewards.length}
        isLoading={isLoading}
        loadingMessage="Loading rewards…"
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
  );
}
