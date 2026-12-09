import { useMemo, useState, type ReactNode } from "react";
import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ConsoleResponse } from "@refref/api-contracts/apps/v1";
import { useTable } from "@tanstack/react-table";
import { X } from "lucide-react";
import {
  CodeCell,
  displayNameOf,
  PersonCell,
} from "@refref/ui/components/cells";
import { ColumnPicker } from "@refref/ui/components/column-picker";
import { gridColumns } from "@refref/ui/components/columns";
import { DataPanel } from "@refref/ui/components/data-panel";
import { RecordPager } from "@refref/ui/components/records-table";
import {
  DataGrid,
  DataGridContainer,
  dataGridFeatures,
} from "@refref/ui/components/reui/data-grid/data-grid";
import { DataGridTable } from "@refref/ui/components/reui/data-grid/data-grid-table";
import { statusVocabulary } from "@refref/ui/components/status-vocabulary";
import { TableSearch } from "@refref/ui/components/table-search";
import { useColumnVisibility } from "@refref/ui/hooks/use-column-visibility";
import { EventDecision } from "../event-decision";
import { FilterSelect } from "../filter-select";
import { formatAgo, formatTimestamp } from "@refref/ui/lib/format";
import {
  consoleQuery,
  projectHref,
  useConsoleQuery,
  useUrlWorkspaceId,
} from "../../lib/console";
import {
  eventStatus,
  nextAttemptText,
  prettyJson,
  processingReasonLabels,
  type ConsoleEvent,
} from "../../lib/event-status";
import { eventStatuses, type EventStatus } from "../../lib/search-values";

export interface EventLogFilters {
  type?: string;
  status?: EventStatus;
}

const column = gridColumns<ConsoleEvent>();

type Participant = ConsoleResponse<"participants.getAll">[number];
/** The loaded participants by ID; stable while the pages do not change. */
const peopleOf = (pages: UseQueryResult<Participant[]>[]) =>
  new Map(pages.flatMap((page) => page.data ?? []).map((p) => [p.id, p]));
const noEvents: ConsoleEvent[] = [];

/** The PersonCell props of a participant, linked to its profile. */
function personOf(
  people: Map<string, Participant>,
  workspaceId: string,
  projectId: string,
  id: string | null,
) {
  if (!id) return undefined;
  const person = people.get(id);
  return {
    id,
    name: person?.name,
    email: person?.email,
    externalId: person?.externalId,
    kind: person?.kind,
    render: (
      <Link to={projectHref(workspaceId, projectId, `participants/${id}`)} />
    ),
  };
}

/** Whether the search text is in the event's type, source ID, or person. */
function matchesText(
  row: ConsoleEvent,
  people: Map<string, Participant>,
  text: string,
) {
  const needle = text.trim().toLowerCase();
  if (!needle) return true;
  const person = row.participantId ? people.get(row.participantId) : undefined;
  return [
    row.type,
    row.sourceEventId,
    person?.name,
    person?.email,
    person?.externalId,
  ].some((value) => value?.toLowerCase().includes(needle));
}

/** A type of event as an outline tag (a category, not a status). */
const TypeTag = ({ type }: { type: string }) => (
  <span className="rounded border px-1.5 py-px font-mono text-[11px]">
    {type}
  </span>
);

/**
 * The event log: the events core received, newest first, 50 per page. Core
 * has no event filters, so the type and status filters apply
 * to the loaded page only, and the page says so.
 */
export function EventLog({
  projectId,
  filters,
  onFiltersChange,
}: {
  projectId: string;
  filters: EventLogFilters;
  onFiltersChange: (filters: EventLogFilters) => void;
}) {
  const workspaceId = useUrlWorkspaceId();
  const [offset, setOffset] = useState(0);
  const events = useConsoleQuery("events.getAll", { offset }, projectId);
  // Names come from the first five participant pages (core page size 50).
  const people = useQueries({
    queries: [0, 50, 100, 150, 200].map((pageOffset) =>
      consoleQuery(
        workspaceId,
        "participants.getAll",
        { offset: pageOffset },
        projectId,
      ),
    ),
    combine: peopleOf,
  });
  const [text, setText] = useState("");

  const rows = events.data ?? noEvents;
  const types = [...new Set(rows.map((row) => row.type))].sort();
  // The grid resets its expanded rows when its data changes identity, so the
  // filtered list keeps its identity until an input changes.
  const visible = useMemo(
    () =>
      rows.filter(
        (row) =>
          (!filters.type || row.type === filters.type) &&
          (!filters.status || eventStatus(row) === filters.status) &&
          matchesText(row, people, text),
      ),
    [rows, filters.type, filters.status, people, text],
  );

  const columns = useMemo(
    () => [
      column.expand((row) => (
        <EventDetail
          event={row}
          projectId={projectId}
          nameOf={(id) => displayNameOf(people.get(id) ?? { id })}
          actor={personOf(
            people,
            workspaceId,
            projectId,
            row.actorParticipantId,
          )}
        />
      )),
      {
        ...column.text("type", "Type", (row) => ({
          primary: <TypeTag type={row.type} />,
        })),
        enableHiding: false,
      },
      // A source event ID can be long; it truncates and copies in full.
      column.text("source", "Source event ID", (row) => ({
        primary: (
          <span className="block max-w-[15rem] font-normal">
            <CodeCell value={row.sourceEventId} />
          </span>
        ),
      })),
      column.person("participant", "Participant", (row) => ({
        ...(personOf(people, workspaceId, projectId, row.participantId) ?? {
          id: row.participantId,
        }),
      })),
      column.status("status", "Status", "event", (row) => eventStatus(row)),
      column.text("reason", "Reason", (row) => ({
        primary: (
          <span className="text-muted-foreground font-normal">
            {row.processingReason
              ? processingReasonLabels[row.processingReason]
              : "-"}
          </span>
        ),
      })),
      column.time("received", "Received", (row) => row.receivedAt),
    ],
    [workspaceId, projectId, people],
  );
  // The expanded row shows why an event waits; the column is optional.
  const columnView = useColumnVisibility("events", { reason: false });
  const table = useTable({
    features: dataGridFeatures,
    columns,
    data: visible,
    state: { columnVisibility: columnView.columnVisibility },
    onColumnVisibilityChange: columnView.onColumnVisibilityChange,
    getRowId: (row) => row.id,
    getRowCanExpand: () => true,
    manualPagination: true,
  });
  const filtered =
    filters.type !== undefined || filters.status !== undefined || text !== "";

  return (
    <div className="space-y-3">
      <DataPanel
        title="Event log"
        description={`Newest first, 50 per page. Filters apply to the ${rows.length} events on this page.`}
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
              label="Search events"
              placeholder="Search type, ID, or participant"
              value={text}
              onChange={setText}
            />
            <FilterSelect
              label="Type"
              value={filters.type}
              allLabel="All types"
              options={types.map((type) => ({ value: type, label: type }))}
              onChange={(type) => onFiltersChange({ ...filters, type })}
            />
            <FilterSelect
              label="Status"
              value={filters.status}
              allLabel="All statuses"
              options={eventStatuses.map((status) => ({
                value: status,
                label: statusVocabulary.event[status].label,
              }))}
              onChange={(status) =>
                onFiltersChange({
                  ...filters,
                  status: eventStatuses.find((value) => value === status),
                })
              }
            />
            {filtered && (
              <button
                type="button"
                onClick={() => {
                  onFiltersChange({});
                  setText("");
                }}
                className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-[13px]"
              >
                <X className="size-3.5" /> Clear
              </button>
            )}
          </>
        }
      >
        {events.error && (
          <p role="alert" className="text-danger p-3 text-[13px]">
            {events.error.message}
          </p>
        )}
        <DataGrid
          table={table}
          recordCount={visible.length}
          isLoading={events.isLoading}
          loadingMessage="Loading events…"
          emptyMessage={
            rows.length === 0
              ? "No events yet. Send a signup event from your server; it shows here."
              : "No event on this page matches. Clear the filters or open the next page."
          }
          tableLayout={{ width: "auto", headerBorder: true, rowBorder: true }}
          tableClassNames={{ base: "text-[13px]" }}
        >
          <DataGridContainer>
            <DataGridTable />
          </DataGridContainer>
        </DataGrid>
      </DataPanel>
      <RecordPager offset={offset} count={rows.length} onChange={setOffset} />
    </div>
  );
}

/**
 * The expanded row: why the event got its decision, the normalized facts,
 * and the processing record.
 */
function EventDetail({
  event,
  projectId,
  nameOf,
  actor,
}: {
  event: ConsoleEvent;
  projectId: string;
  nameOf: (participantId: string) => string;
  actor: Parameters<typeof PersonCell>[0] | undefined;
}) {
  const pending = event.processingState === "pending";
  const facts: [string, ReactNode][] = [
    [
      "Processing",
      event.processingReason
        ? processingReasonLabels[event.processingReason]
        : "Processed",
    ],
    ["Attempts", event.attemptCount],
    [
      "Next attempt",
      pending ? (
        <span title={formatTimestamp(event.nextAttemptAt)}>
          {nextAttemptText(event.nextAttemptAt)}
        </span>
      ) : (
        "-"
      ),
    ],
    [
      "Occurred",
      <span key="occurred" title={formatTimestamp(event.occurredAt)}>
        {formatAgo(event.occurredAt)}
      </span>,
    ],
    ["Actor", actor ? <PersonCell {...actor} /> : "-"],
    ["Event ID", <CodeCell key="id" value={event.id} />],
  ];
  return (
    <div className="grid gap-4 p-3 pt-0 md:grid-cols-[1fr_18rem]">
      <div className="min-w-0 space-y-1">
        <div className="text-muted-foreground text-[11px] font-medium">
          Why this decision
        </div>
        <EventDecision
          projectId={projectId}
          eventId={event.id}
          nameOf={nameOf}
        />
        <div className="text-muted-foreground pt-2 text-[11px] font-medium">
          Normalized facts
        </div>
        <pre className="bg-muted/50 max-h-72 overflow-auto rounded-md p-3 font-mono text-[12px] break-words whitespace-pre-wrap">
          {prettyJson(event.normalizedFacts)}
        </pre>
      </div>
      <dl className="divide-y self-start rounded-md border text-[12px]">
        {facts.map(([label, value]) => (
          <div
            key={label}
            className="grid grid-cols-[6.5rem_1fr] items-center gap-2 px-3 py-1.5"
          >
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
