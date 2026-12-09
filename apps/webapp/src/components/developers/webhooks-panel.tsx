import { useId, useMemo, useState } from "react";
import { useTable } from "@tanstack/react-table";
import { Plus, Webhook } from "lucide-react";
import { toast } from "@refref/ui/components/toast";
import type { ConsoleResponse } from "@refref/api-contracts/apps/v1";
import {
  webhookDeliveryStates,
  webhookEventTypes,
  webhookFulfillmentModes,
} from "@refref/types";
import { gridColumns } from "@refref/ui/components/columns";
import { DataPanel } from "@refref/ui/components/data-panel";
import { EmptyState } from "@refref/ui/components/empty-state";
import { RecordPager } from "@refref/ui/components/records-table";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";
import {
  DataGrid,
  DataGridContainer,
  dataGridFeatures,
} from "@refref/ui/components/reui/data-grid/data-grid";
import { DataGridTable } from "@refref/ui/components/reui/data-grid/data-grid-table";
import { rowMenuColumn } from "@refref/ui/components/row-menu";
import { FilterSelect } from "../filter-select";
import { EntityStatus } from "@refref/ui/components/entity-status";
import { statusVocabulary } from "@refref/ui/components/status-vocabulary";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@refref/ui/components/ui/alert-dialog";
import { Button } from "@refref/ui/components/ui/button";
import { Checkbox } from "@refref/ui/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@refref/ui/components/ui/dialog";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@refref/ui/components/ui/dropdown-menu";
import { Input } from "@refref/ui/components/ui/input";
import { Label } from "@refref/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@refref/ui/components/ui/select";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { formatTimestamp } from "@refref/ui/lib/format";
import { useConsoleMutation, useConsoleQuery } from "../../lib/console";
import { nextAttemptText } from "../../lib/event-status";
import { SecretDialog } from "../secret-dialog";

type Endpoint = ConsoleResponse<"webhooks.getAll">[number];
type Delivery = ConsoleResponse<"webhooks.deliveries">[number];
type Attempt = ConsoleResponse<"webhooks.attempts">[number];
type EventType = (typeof webhookEventTypes)[number];
type FulfillmentMode = (typeof webhookFulfillmentModes)[number];
type DeliveryState = (typeof webhookDeliveryStates)[number];

const eventTypeHelp: Record<EventType, string> = {
  "participant.created": "RefRef creates a participant.",
  "referral.created": "A referee is attributed to a referrer.",
  "referral.voided": "An operator voids a referral and its rewards.",
  "event.recorded": "RefRef records an event and its attribution.",
  "reward.earned": "A participant earns a reward.",
  "reward.voided": "An operator voids a reward.",
  "reward.fulfilled": "A reward is marked fulfilled.",
  "reward.revoked": "A fulfilled reward is revoked.",
};

/** The fulfillment modes in plain words: in full, and short for the list. */
const modeLabels: Record<FulfillmentMode, string> = {
  on_delivery: "Mark rewards fulfilled when the endpoint answers 2xx",
  explicit: "Wait for the product to confirm each reward",
};
const modeShortLabels: Record<FulfillmentMode, string> = {
  on_delivery: "On a 2xx answer",
  explicit: "Product confirms",
};
/** The Select labels of the event types: the type names themselves. */
const eventTypeLabels = Object.fromEntries(
  webhookEventTypes.map((type) => [type, type]),
);
const acceptedHelp =
  "Answer 202 Accepted to acknowledge a reward without marking it fulfilled.";

const endpointInvalidates = ["webhooks.getAll" as const];
const column = gridColumns<Endpoint>();
const deliveryColumn = gridColumns<Delivery>();
const attemptColumn = gridColumns<Attempt>();
const noEndpoints: Endpoint[] = [];
const noDeliveries: Delivery[] = [];
const noAttempts: Attempt[] = [];

/** An event type as an outline tag (a category, not a status). */
const TypeTag = ({ type }: { type: string }) => (
  <span className="rounded border px-1.5 py-px font-mono text-[11px]">
    {type}
  </span>
);

/**
 * The webhook endpoints of the Project and their delivery log. Every member sees them; only an owner or admin changes
 * them. A signing secret shows once, after create and after rotate.
 */
export function WebhooksPanel({ projectId }: { projectId: string }) {
  const isAdmin = useIsWorkspaceAdmin() === true;
  const endpoints = useConsoleQuery("webhooks.getAll", {}, projectId);
  const [editing, setEditing] = useState<Endpoint | "new" | null>(null);
  const [removing, setRemoving] = useState<Endpoint | null>(null);
  const [rotating, setRotating] = useState<Endpoint | null>(null);
  const [testing, setTesting] = useState<Endpoint | null>(null);
  const [secret, setSecret] = useState<{
    value: string;
    rotated: boolean;
  } | null>(null);

  const create = useConsoleMutation("webhooks.create", {
    projectId,
    invalidates: endpointInvalidates,
    onSuccess: (endpoint) => {
      setEditing(null);
      setSecret({ value: endpoint.secret, rotated: false });
    },
    onError: (error) => toast.error(error.message),
  });
  const update = useConsoleMutation("webhooks.update", {
    projectId,
    invalidates: endpointInvalidates,
    onSuccess: (endpoint, input) => {
      setEditing(null);
      toast.success(
        input.enabled === undefined
          ? "Endpoint saved."
          : endpoint.enabled
            ? "Endpoint enabled."
            : "Endpoint disabled. Its pending deliveries fail.",
      );
    },
    onError: (error) => toast.error(error.message),
  });
  const updateEndpoint = update.mutate;
  const remove = useConsoleMutation("webhooks.remove", {
    projectId,
    invalidates: [...endpointInvalidates, "webhooks.deliveries"],
    onSuccess: () => {
      setRemoving(null);
      toast.success("Endpoint removed.");
    },
    onError: (error) => toast.error(error.message),
  });
  const { mutate: rotateSecret } = useConsoleMutation("webhooks.rotateSecret", {
    projectId,
    invalidates: endpointInvalidates,
    onSuccess: (endpoint) =>
      setSecret({ value: endpoint.secret, rotated: true }),
    onError: (error) => toast.error(error.message),
  });
  const sendTest = useConsoleMutation("webhooks.sendTest", {
    projectId,
    onSuccess: (result) =>
      result.ok
        ? toast.success(`Test event delivered (${result.statusCode}).`)
        : toast.error(
            `Test event not delivered: ${
              result.error ??
              (result.statusCode === null
                ? "no answer"
                : `the endpoint answered ${result.statusCode}`)
            }.`,
          ),
    onError: (error) => toast.error(error.message),
  });

  const columns = useMemo(
    () => [
      {
        ...column.text("url", "URL", (endpoint) => ({
          primary: (
            <span className="font-mono text-[12px]">{endpoint.url}</span>
          ),
          secondary: endpoint.description ?? undefined,
          strong: true,
        })),
        enableHiding: false,
      },
      column.text("events", "Events", (endpoint) => ({
        primary: (
          <span className="flex flex-wrap gap-1">
            {endpoint.eventTypes.map((type) => (
              <TypeTag key={type} type={type} />
            ))}
          </span>
        ),
      })),
      column.text("version", "API version", (endpoint) => ({
        primary: (
          <span className="font-mono text-[12px]">{endpoint.apiVersion}</span>
        ),
      })),
      column.text("mode", "Fulfillment", (endpoint) => ({
        primary: (
          <span title={modeLabels[endpoint.fulfillmentMode]}>
            {modeShortLabels[endpoint.fulfillmentMode]}
          </span>
        ),
      })),
      column.text("enabled", "Status", (endpoint) => ({
        primary: (
          <EntityStatus
            kind="webhookEndpoint"
            value={endpoint.enabled ? "enabled" : "disabled"}
          />
        ),
      })),
      column.time("created", "Created", (endpoint) => endpoint.createdAt),
      rowMenuColumn<Endpoint>(
        (endpoint) => endpoint.url,
        (endpoint) =>
          isAdmin && (
            <>
              <DropdownMenuItem onClick={() => setEditing(endpoint)}>
                Edit
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setTesting(endpoint)}>
                Send test event…
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setRotating(endpoint)}>
                Rotate secret
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() =>
                  updateEndpoint({
                    endpointId: endpoint.id,
                    enabled: !endpoint.enabled,
                  })
                }
              >
                {endpoint.enabled ? "Disable" : "Enable"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setRemoving(endpoint)}
              >
                Remove…
              </DropdownMenuItem>
            </>
          ),
      ),
    ],
    [isAdmin, updateEndpoint],
  );
  const table = useTable({
    features: dataGridFeatures,
    columns,
    data: endpoints.data ?? noEndpoints,
    getRowId: (endpoint) => endpoint.id,
  });

  const addButton = isAdmin && (
    <Button size="sm" className="h-7" onClick={() => setEditing("new")}>
      <Plus /> Add endpoint
    </Button>
  );

  return (
    <div className="space-y-4">
      {endpoints.data?.length === 0 ? (
        <EmptyState
          icon={<Webhook />}
          title="No webhook endpoints yet"
          description="RefRef posts events to an endpoint on your server, so your product can grant each reward and act on referrals."
          action={addButton || undefined}
        />
      ) : (
        <DataPanel
          title="Webhook endpoints"
          description="RefRef posts each event to the endpoints that subscribe to its type."
          actions={addButton}
        >
          {endpoints.error && (
            <p role="alert" className="text-danger p-3 text-[13px]">
              {endpoints.error.message}
            </p>
          )}
          <DataGrid
            table={table}
            recordCount={endpoints.data?.length ?? 0}
            isLoading={endpoints.isLoading}
            loadingMessage="Loading endpoints…"
            tableLayout={{ width: "auto", headerBorder: true, rowBorder: true }}
            tableClassNames={{ base: "text-[13px]" }}
          >
            <DataGridContainer>
              <DataGridTable />
            </DataGridContainer>
          </DataGrid>
        </DataPanel>
      )}

      <SigningHelp />

      <DeliveryLog
        projectId={projectId}
        endpoints={endpoints.data ?? noEndpoints}
        isAdmin={isAdmin}
      />

      {editing !== null && (
        <EndpointDialog
          endpoint={editing === "new" ? null : editing}
          pending={create.isPending || update.isPending}
          onClose={() => setEditing(null)}
          onSubmit={(values) =>
            editing === "new"
              ? create.mutate(values)
              : update.mutate({ endpointId: editing.id, ...values })
          }
        />
      )}

      <SecretDialog
        secret={secret?.value ?? null}
        title={secret?.rotated ? "New signing secret" : "Endpoint added"}
        label="Signing secret"
        description={`Copy the signing secret now. RefRef shows it only once.${
          secret?.rotated
            ? " The old secret keeps signing for 24 hours; update your server in that time."
            : ""
        }`}
        onClose={() => setSecret(null)}
      />

      {testing !== null && (
        <TestEventDialog
          endpoint={testing}
          onClose={() => setTesting(null)}
          onSend={(eventType) => {
            sendTest.mutate({ endpointId: testing.id, eventType });
            setTesting(null);
          }}
        />
      )}

      <AlertDialog
        open={rotating !== null}
        onOpenChange={(open) => !open && setRotating(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rotate the signing secret?</AlertDialogTitle>
            <AlertDialogDescription>
              RefRef signs with a new secret at once. The current secret keeps
              signing for 24 hours, so update your server in that time. A second
              rotation in those 24 hours ends the oldest secret at once.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="secondary" onClick={() => setRotating(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (rotating) rotateSecret({ endpointId: rotating.id });
                setRotating(null);
              }}
            >
              Rotate secret
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this endpoint?</AlertDialogTitle>
            <AlertDialogDescription>
              RefRef stops sending events to {removing?.url}. You cannot undo a
              remove; add the endpoint again to get events, with a new secret.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              variant="secondary"
              onClick={() => setRemoving(null)}
              disabled={remove.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() =>
                removing && remove.mutate({ endpointId: removing.id })
              }
            >
              Remove endpoint
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** How a receiver verifies a request and answers it. */
function SigningHelp() {
  return (
    <Frame spacing="sm">
      <FrameHeader>
        <FrameTitle className="text-[13px] font-medium">
          Verify each request
        </FrameTitle>
        <FrameDescription className="text-[11px]">
          Requests follow the Standard Webhooks specification, so its libraries
          verify them. The HMAC key is the text after <code>whsec_</code> in the
          endpoint secret, decoded from base64. After a rotation, the header has
          one <code>v1</code> signature for each secret for 24 hours. Use{" "}
          <code>webhook-id</code> to ignore a repeated event.
        </FrameDescription>
      </FrameHeader>
      <FramePanel className="space-y-2 p-3 text-[12px]">
        <pre className="bg-muted/50 overflow-x-auto rounded-md p-3 font-mono whitespace-pre">
          {`webhook-id: <event ID, the same on each retry>
webhook-timestamp: <unix seconds>
webhook-signature: v1,<base64 HMAC-SHA256 of "<webhook-id>.<webhook-timestamp>.<raw body>">`}
        </pre>
        <p className="text-muted-foreground">{acceptedHelp}</p>
      </FramePanel>
    </Frame>
  );
}

/** Sends a signed sample event of one type to an endpoint, at once. */
function TestEventDialog({
  endpoint,
  onClose,
  onSend,
}: {
  endpoint: Endpoint;
  onClose: () => void;
  onSend: (eventType: EventType) => void;
}) {
  const [eventType, setEventType] = useState<EventType>(
    endpoint.eventTypes[0] ?? "reward.earned",
  );
  const id = useId();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Send a test event</DialogTitle>
          <DialogDescription>
            RefRef signs a sample event of the type and posts it to{" "}
            {endpoint.url} at once. A test is not stored, and its ID starts with{" "}
            <code>wev_test_</code>.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-type`}>Event type</Label>
          <Select
            value={eventType}
            onValueChange={(value) =>
              setEventType(
                webhookEventTypes.find((option) => option === value) ??
                  eventType,
              )
            }
            items={eventTypeLabels}
          >
            <SelectTrigger id={`${id}-type`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {webhookEventTypes.map((option) => (
                <SelectItem key={option} value={option}>
                  {option}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-muted-foreground text-[12px]">
            {eventTypeHelp[eventType]}
          </p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => onSend(eventType)}>Send test event</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface EndpointValues {
  url: string;
  description: string | null;
  eventTypes: EventType[];
  fulfillmentMode: FulfillmentMode;
}

/** Add or edit an endpoint: its URL, its event types, and its mode. */
function EndpointDialog({
  endpoint,
  pending,
  onClose,
  onSubmit,
}: {
  endpoint: Endpoint | null;
  pending: boolean;
  onClose: () => void;
  onSubmit: (values: EndpointValues) => void;
}) {
  const [url, setUrl] = useState(endpoint?.url ?? "");
  const [description, setDescription] = useState(endpoint?.description ?? "");
  const [eventTypes, setEventTypes] = useState<EventType[]>(
    endpoint?.eventTypes ?? [...webhookEventTypes],
  );
  const [mode, setMode] = useState<FulfillmentMode>(
    endpoint?.fulfillmentMode ?? "on_delivery",
  );
  const id = useId();
  const canSubmit = url.trim() !== "" && eventTypes.length > 0;
  const toggle = (type: EventType, checked: boolean) =>
    setEventTypes(
      webhookEventTypes.filter((option) =>
        option === type ? checked : eventTypes.includes(option),
      ),
    );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSubmit)
              onSubmit({
                url: url.trim(),
                description: description.trim() || null,
                eventTypes,
                fulfillmentMode: mode,
              });
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {endpoint ? "Edit endpoint" : "Add endpoint"}
            </DialogTitle>
            <DialogDescription>
              RefRef posts the events that you select to this URL, signed with
              the endpoint secret. A new endpoint keeps the current API version.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-url`}>URL</Label>
            <Input
              id={`${id}-url`}
              name="url"
              type="url"
              placeholder="https://example.com/webhooks/refref"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-description`}>Description (optional)</Label>
            <Input
              id={`${id}-description`}
              name="description"
              maxLength={200}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
          <fieldset className="grid gap-2">
            <legend className="mb-1.5 text-sm font-medium">Events</legend>
            {webhookEventTypes.map((type) => (
              <label key={type} className="flex items-start gap-2 text-[13px]">
                <Checkbox
                  className="mt-0.5"
                  aria-label={type}
                  checked={eventTypes.includes(type)}
                  onCheckedChange={(checked) => toggle(type, checked)}
                />
                <span>
                  <span className="font-mono text-[12px]">{type}</span>
                  <span className="text-muted-foreground block text-[12px]">
                    {eventTypeHelp[type]}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-mode`}>Fulfillment</Label>
            <Select
              value={mode}
              onValueChange={(value) =>
                setMode(
                  webhookFulfillmentModes.find((option) => option === value) ??
                    "on_delivery",
                )
              }
              items={modeLabels}
            >
              <SelectTrigger id={`${id}-mode`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {webhookFulfillmentModes.map((option) => (
                  <SelectItem key={option} value={option}>
                    {modeLabels[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-muted-foreground text-[12px]">
              {mode === "on_delivery"
                ? `A 2xx answer to reward.earned marks the reward fulfilled. ${acceptedHelp}`
                : "A 2xx answer only acknowledges the event. Your product confirms each reward through the API when it grants it."}
            </p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit || pending}>
              {endpoint ? "Save endpoint" : "Add endpoint"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The deliveries of all endpoints, newest first, 50 per page. */
function DeliveryLog({
  projectId,
  endpoints,
  isAdmin,
}: {
  projectId: string;
  endpoints: Endpoint[];
  isAdmin: boolean;
}) {
  const [offset, setOffset] = useState(0);
  const [state, setState] = useState<DeliveryState | undefined>();
  const [inspecting, setInspecting] = useState<Delivery | null>(null);
  const deliveries = useConsoleQuery(
    "webhooks.deliveries",
    { offset, ...(state && { state }) },
    projectId,
  );
  const {
    mutate: resend,
    isPending: resending,
    variables: resent,
  } = useConsoleMutation("webhooks.resend", {
    projectId,
    invalidates: ["webhooks.deliveries", "webhooks.attempts"],
    onSuccess: () => toast.success("Delivery replayed. It starts again."),
    onError: (error) => toast.error(error.message),
  });
  const rows = deliveries.data ?? noDeliveries;
  const urls = useMemo(
    () => new Map(endpoints.map((endpoint) => [endpoint.id, endpoint.url])),
    [endpoints],
  );

  const columns = useMemo(
    () => [
      deliveryColumn.text("event", "Event", (delivery) => ({
        primary: <TypeTag type={delivery.eventType} />,
        secondary: delivery.eventId,
        monoSecondary: true,
      })),
      deliveryColumn.text("endpoint", "Endpoint", (delivery) => ({
        primary: (
          <span className="block max-w-[16rem] truncate font-mono text-[12px] font-normal">
            {urls.get(delivery.endpointId) ?? delivery.endpointId}
          </span>
        ),
      })),
      deliveryColumn.text("state", "State", (delivery) => ({
        primary: <EntityStatus kind="webhookDelivery" value={delivery.state} />,
      })),
      deliveryColumn.text("attempts", "Attempts", (delivery) => ({
        primary: (
          <Button
            size="sm"
            variant="link"
            className="h-auto p-0 text-[13px] tabular-nums"
            aria-label={`Attempts of ${delivery.eventType} delivery ${delivery.id}`}
            onClick={() => setInspecting(delivery)}
          >
            {delivery.attemptCount}
          </Button>
        ),
      })),
      deliveryColumn.text("response", "Last response", (delivery) => ({
        primary:
          delivery.lastStatusCode === null ? "-" : delivery.lastStatusCode,
        secondary: delivery.lastError ?? undefined,
      })),
      deliveryColumn.text(
        "next",
        "Next attempt",
        (delivery) => ({
          align: "end",
          primary:
            delivery.state === "pending" ? (
              <span title={formatTimestamp(delivery.nextAttemptAt)}>
                {nextAttemptText(delivery.nextAttemptAt)}
              </span>
            ) : (
              "-"
            ),
        }),
        { align: "end" },
      ),
      deliveryColumn.time(
        "created",
        "Created",
        (delivery) => delivery.createdAt,
      ),
      deliveryColumn.text(
        "replay",
        "",
        (delivery) => ({
          align: "end",
          primary: isAdmin && delivery.state !== "pending" && (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-[13px]"
              aria-label={`Replay ${delivery.eventType} delivery ${delivery.id}`}
              disabled={resending && resent.deliveryId === delivery.id}
              onClick={() => resend({ deliveryId: delivery.id })}
            >
              {resending && resent.deliveryId === delivery.id
                ? "Replaying…"
                : "Replay"}
            </Button>
          ),
        }),
        { align: "end" },
      ),
    ],
    [urls, isAdmin, resend, resending, resent],
  );
  const table = useTable({
    features: dataGridFeatures,
    columns,
    data: rows,
    getRowId: (delivery) => delivery.id,
  });

  return (
    <div className="space-y-3">
      <DataPanel
        title="Deliveries"
        description="Newest first, 50 per page. RefRef tries again for 72 hours, then fails the delivery."
        toolbar={
          <FilterSelect
            label="State"
            allLabel="All states"
            value={state}
            options={webhookDeliveryStates.map((value) => ({
              value,
              label: statusVocabulary.webhookDelivery[value].label,
            }))}
            onChange={(next) => {
              setOffset(0);
              setState(webhookDeliveryStates.find((value) => value === next));
            }}
          />
        }
      >
        {deliveries.error && (
          <p role="alert" className="text-danger p-3 text-[13px]">
            {deliveries.error.message}
          </p>
        )}
        <DataGrid
          table={table}
          recordCount={rows.length}
          isLoading={deliveries.isLoading}
          loadingMessage="Loading deliveries…"
          emptyMessage={
            state
              ? "No delivery in this state."
              : "No deliveries yet. RefRef sends one when an event occurs."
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
      {inspecting && (
        <AttemptsDialog
          projectId={projectId}
          delivery={inspecting}
          onClose={() => setInspecting(null)}
        />
      )}
    </div>
  );
}

/** The attempts of one delivery, newest first. */
function AttemptsDialog({
  projectId,
  delivery,
  onClose,
}: {
  projectId: string;
  delivery: Delivery;
  onClose: () => void;
}) {
  const attempts = useConsoleQuery(
    "webhooks.attempts",
    { deliveryId: delivery.id },
    projectId,
  );
  const columns = useMemo(
    () => [
      attemptColumn.time("attempted", "Time", (attempt) => attempt.attemptedAt),
      attemptColumn.text("status", "Response", (attempt) => ({
        primary: attempt.statusCode ?? "-",
        secondary: attempt.error ?? undefined,
      })),
      attemptColumn.text(
        "duration",
        "Duration",
        (attempt) => ({
          align: "end",
          primary: `${attempt.durationMs} ms`,
        }),
        { align: "end" },
      ),
    ],
    [],
  );
  const table = useTable({
    features: dataGridFeatures,
    columns,
    data: attempts.data ?? noAttempts,
    getRowId: (attempt) => attempt.id,
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Delivery attempts</DialogTitle>
          <DialogDescription>
            <span className="font-mono">{delivery.eventType}</span>, event{" "}
            <span className="font-mono">{delivery.eventId}</span>. Newest first;
            a replay keeps the earlier attempts.
          </DialogDescription>
        </DialogHeader>
        {attempts.error && (
          <p role="alert" className="text-danger text-[13px]">
            {attempts.error.message}
          </p>
        )}
        <DataGrid
          table={table}
          recordCount={attempts.data?.length ?? 0}
          isLoading={attempts.isLoading}
          loadingMessage="Loading attempts…"
          emptyMessage="No attempt yet."
          tableLayout={{ width: "auto", headerBorder: true, rowBorder: true }}
          tableClassNames={{ base: "text-[13px]" }}
        >
          <DataGridContainer>
            <DataGridTable />
          </DataGridContainer>
        </DataGrid>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
