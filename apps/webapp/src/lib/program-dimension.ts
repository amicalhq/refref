import { useConsoleQuery } from "./console";

/**
 * Whether the Project has more than one Program. Most Projects run one
 * referral Program, so a Program filter, a Program column, or a breakdown
 * by Program shows only when there is a choice to make.
 */
export function useHasManyPrograms(projectId: string): boolean {
  const programs = useConsoleQuery("program.getAll", {}, projectId);
  return (programs.data?.length ?? 0) > 1;
}
