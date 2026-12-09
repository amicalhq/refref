import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Check, X } from "lucide-react";
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";
import { cn } from "@refref/ui/lib/utils";
import { projectHref, useUrlWorkspaceId } from "../lib/console";

const checklistKey = (projectId: string) =>
  `refref:checklist-dismissed:${projectId}`;

export function SetupChecklist({
  projectId,
  steps,
}: {
  projectId: string;
  steps: {
    program: boolean;
    event: boolean;
    widget: boolean;
    referral: boolean;
  };
}) {
  const workspaceId = useUrlWorkspaceId();
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(checklistKey(projectId)) === "1";
    } catch {
      return false;
    }
  });
  const items = [
    {
      done: steps.program,
      title: "Create a Program",
      detail: "Set the rewards for referrers and the people they refer.",
      page: "programs",
    },
    {
      done: steps.event,
      title: "Send a test event from your server",
      detail: "A signup or purchase event; Developers shows the code.",
      page: "developers",
    },
    {
      done: steps.widget,
      title: "Embed the Widget in a Program",
      detail: "Customers get their referral link and code from it.",
      page: "programs",
    },
    {
      done: steps.referral,
      title: "Get the first referral",
      detail: "Sign up through a referral link to see the whole flow.",
      page: "referrals",
    },
  ];
  const done = items.filter((item) => item.done).length;
  if (dismissed || done === items.length) return null;
  return (
    <Frame spacing="sm">
      <FrameHeader className="flex-row items-center justify-between">
        <div>
          <FrameTitle className="text-[13px] font-medium">
            Set up this Project
          </FrameTitle>
          <FrameDescription className="text-[11px]">
            {done} of {items.length} done
          </FrameDescription>
        </div>
        <button
          type="button"
          aria-label="Dismiss the setup steps"
          onClick={() => {
            setDismissed(true);
            try {
              localStorage.setItem(checklistKey(projectId), "1");
            } catch {
              // It stays dismissed for this visit.
            }
          }}
          className="text-muted-foreground hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </FrameHeader>
      <div className="grid gap-1 md:grid-cols-4">
        {items.map((item, index) => (
          <FramePanel key={item.title} className="p-0">
            <Link
              to={projectHref(workspaceId, projectId, item.page)}
              className={cn(
                "hover:bg-muted/40 flex h-full gap-3 p-3",
                item.done && "opacity-60",
              )}
            >
              <span
                className={cn(
                  "grid size-5 shrink-0 place-items-center rounded-full border text-[11px] font-medium",
                  item.done && "bg-success border-success text-background",
                )}
              >
                {item.done ? <Check className="size-3" /> : index + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-[13px] font-medium">
                  {item.title}
                </span>
                <span className="text-muted-foreground block text-[11px]">
                  {item.detail}
                </span>
              </span>
            </Link>
          </FramePanel>
        ))}
      </div>
    </Frame>
  );
}
