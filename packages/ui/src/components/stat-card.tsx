import type { ReactNode } from "react";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";
import { Skeleton } from "@refref/ui/components/ui/skeleton";

/**
 * A metric in a frame: title and change in the frame, and the value, an
 * optional progress bar, and up to three sub-metrics in the panel. The bar
 * uses the brand gradient, which shows progress and never a meaning.
 */
export function StatCard({
  title,
  description,
  change,
  value,
  caption,
  progress,
  stats = [],
  loading = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** For example a `DeltaBadge`. */
  change?: ReactNode;
  value: ReactNode;
  caption?: ReactNode;
  /** 0 to 1. */
  progress?: number;
  stats?: { label: ReactNode; value: ReactNode }[];
  /** The data is loading: placeholders replace the values, not zeros. */
  loading?: boolean;
}) {
  return (
    <Frame spacing="sm">
      <FrameHeader className="flex-row items-start justify-between gap-2">
        <div className="min-w-0">
          <FrameTitle className="text-[13px] font-medium">{title}</FrameTitle>
          {description && (
            <FrameDescription className="text-[11px]">
              {description}
            </FrameDescription>
          )}
        </div>
        {change}
      </FrameHeader>
      <FramePanel>
        <div className="flex items-end justify-between gap-2">
          <span className="font-heading text-[28px] leading-none font-semibold tabular-nums">
            {loading ? <Skeleton className="h-7 w-20" /> : value}
          </span>
          {caption && (
            <span className="text-muted-foreground text-[11px]">{caption}</span>
          )}
        </div>
        {progress !== undefined && (
          <div className="bg-muted mt-3 h-1 rounded-full">
            <div
              className="bg-brand-gradient h-1 rounded-full"
              style={{
                width: `${loading ? 0 : Math.min(1, Math.max(0, progress)) * 100}%`,
              }}
            />
          </div>
        )}
        {stats.length > 0 && (
          <div className="mt-3 grid grid-cols-3 gap-2 text-[13px]">
            {stats.map((stat, index) => (
              <div key={index} className="min-w-0">
                <div className="truncate font-medium tabular-nums">
                  {loading ? (
                    <Skeleton className="my-0.5 h-4 w-10" />
                  ) : (
                    stat.value
                  )}
                </div>
                <div className="text-muted-foreground truncate text-[11px]">
                  {stat.label}
                </div>
              </div>
            ))}
          </div>
        )}
      </FramePanel>
    </Frame>
  );
}
