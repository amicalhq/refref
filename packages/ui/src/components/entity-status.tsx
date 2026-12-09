import { StatusBadge } from "@refref/ui/components/status-badge";
import {
  statusVocabulary,
  type StatusEntry,
  type StatusKind,
  type StatusValue,
} from "@refref/ui/components/status-vocabulary";

/**
 * The status of a record, from the status vocabulary: one label, one tone,
 * one stage icon, and the meaning as a tooltip. Use it for every status in the Console.
 * `title` replaces the tooltip when the record says more than its status,
 * for example why a delivery waits.
 */
export function EntityStatus<Kind extends StatusKind>({
  kind,
  value,
  title,
  className,
}: {
  kind: Kind;
  value: StatusValue<Kind>;
  title?: string;
  className?: string;
}) {
  const entry = statusVocabulary[kind][value] as StatusEntry;
  return (
    <span title={title ?? entry.description} className="inline-flex">
      <StatusBadge tone={entry.tone} shape={entry.shape} className={className}>
        {entry.label}
      </StatusBadge>
    </span>
  );
}
