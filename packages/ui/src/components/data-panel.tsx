import type { ReactNode } from "react";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";

/**
 * A list in a frame: title, description, and actions in the frame; an
 * optional toolbar and the table in the panel. The toolbar reads left to
 * right: the text search, then view tabs and filters; `toolbarEnd` (the
 * column picker) sits at its right end.
 */
export function DataPanel({
  title,
  description,
  actions,
  toolbar,
  toolbarEnd,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  toolbar?: ReactNode;
  toolbarEnd?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Frame spacing="sm">
      <FrameHeader className="flex-row items-center justify-between gap-2">
        <div className="min-w-0">
          <FrameTitle className="text-[13px] font-medium">{title}</FrameTitle>
          {description && (
            <FrameDescription className="text-[11px]">
              {description}
            </FrameDescription>
          )}
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </FrameHeader>
      <FramePanel className="p-0">
        {(toolbar || toolbarEnd) && (
          <div className="flex flex-wrap items-center gap-2 border-b p-2">
            {toolbar}
            {toolbarEnd && (
              <div className="ml-auto flex items-center gap-2">
                {toolbarEnd}
              </div>
            )}
          </div>
        )}
        {children}
      </FramePanel>
    </Frame>
  );
}
