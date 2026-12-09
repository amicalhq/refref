import type {
  ConsoleOperation,
  ConsoleResponse,
} from "@refref/api-contracts/apps/v1";
import { useConsoleQuery } from "../lib/console";

/**
 * After a change on the Referrers pages, the participant and the lists that
 * mark it load again.
 */
export const referrerInvalidates: ConsoleOperation[] = [
  "participants.getById",
  "participants.getAll",
  "referrers.getAll",
];

/** The Programs of an enrollment form. Only an owner or admin loads them. */
export const useEnrollmentPrograms = (
  projectId: string,
  isAdmin: boolean | undefined,
) =>
  useConsoleQuery("program.getAll", {}, projectId, {
    enabled: isAdmin === true,
  });

/** The Program select of an enrollment form. */
export function ProgramSelect({
  programs,
  className,
}: {
  programs: ConsoleResponse<"program.getAll"> | undefined;
  className: string;
}) {
  return (
    <select
      aria-label="Program"
      name="programId"
      required
      className={className}
    >
      {programs?.map((program) => (
        <option value={program.id} key={program.id}>
          {program.name}
        </option>
      ))}
    </select>
  );
}
