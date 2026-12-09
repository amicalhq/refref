import {
  participantKindLabels,
  participantKinds,
  type ParticipantKind,
} from "@refref/types";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@refref/ui/components/ui/select";

/**
 * The kind of a participant that the operator names by its ID in the
 * product: a person or a company. It goes beside the ID field.
 */
export function ParticipantKindSelect({
  value,
  onChange,
}: {
  value: ParticipantKind;
  onChange: (kind: ParticipantKind) => void;
}) {
  return (
    <Select
      value={value}
      onValueChange={(next) => next && onChange(next)}
      items={participantKindLabels}
    >
      <SelectTrigger className="w-36" aria-label="Kind">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {participantKinds.map((kind) => (
          <SelectItem key={kind} value={kind}>
            {participantKindLabels[kind]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
