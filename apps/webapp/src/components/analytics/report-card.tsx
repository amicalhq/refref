import type { ReactNode } from "react";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";

/**
 * A card of a report row: a
 * question as the title, one control on the right, the content, and the
 * actions at the bottom.
 */
export function ReportCard({
  title,
  description,
  control,
  footer,
  children,
}: {
  title: string;
  description?: ReactNode;
  control?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Frame spacing="sm">
      <FrameHeader className="flex-row flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <FrameTitle className="text-[13px] font-medium">{title}</FrameTitle>
          {description && (
            <FrameDescription className="text-[11px]">
              {description}
            </FrameDescription>
          )}
        </div>
        {control}
      </FrameHeader>
      <FramePanel className="flex flex-col p-0">
        {children}
        {footer && (
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2">
            {footer}
          </div>
        )}
      </FramePanel>
    </Frame>
  );
}
