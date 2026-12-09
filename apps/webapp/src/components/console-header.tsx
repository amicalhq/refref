import { Check, ChevronDown, Plus, Search } from "lucide-react";
import { Link, useLocation } from "@tanstack/react-router";
import { AppHeader, HeaderCrumbs } from "@refref/ui/components/app-shell";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@refref/ui/components/ui/dropdown-menu";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { cn } from "@refref/ui/lib/utils";
import { projectHref, useProjectPair, useUrlWorkspaceId } from "../lib/console";
import { navItemOf } from "../lib/console-nav";
import { useCurrentRecordTitle } from "../lib/record-title";

/**
 * The same Console page on another Project of the Workspace. A record ID
 * belongs to one Project, so a record page opens the list of its section
 * instead.
 */
function samePageOn(
  pathname: string,
  workspaceId: string,
  from: string,
  to: string,
): string {
  const { item } = navItemOf(pathname, from);
  return projectHref(workspaceId, to, item?.path ?? "home");
}

/**
 * The Console header: the Project switcher
 * with the Live/Sandbox toggle attached, and the page and record breadcrumb.
 * The toggle says whether the Project is the Sandbox. The search is in the
 * sidebar, with a button here on a phone.
 */
export function ConsoleHeader() {
  const workspaceId = useUrlWorkspaceId();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { projectId, projects, pair } = useProjectPair();
  const page = projectId ? navItemOf(pathname, projectId) : undefined;
  const recordTitle = useCurrentRecordTitle();

  return (
    <AppHeader>
      {projectId && (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`Project: ${pair?.name ?? "Project"}. Switch Project`}
              className="hover:bg-muted flex min-w-0 shrink items-center gap-1.5 rounded-md px-1.5 py-1 font-medium"
            >
              <span
                aria-hidden
                className="bg-foreground text-background grid size-4 place-items-center rounded text-[9px] font-bold"
              >
                {(pair?.name ?? "?").slice(0, 1).toUpperCase()}
              </span>
              <span className="max-w-32 truncate">
                {pair?.name ?? <Skeleton className="h-3.5 w-16" />}
              </span>
              <ChevronDown className="size-3 shrink-0 opacity-50" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-56">
              <DropdownMenuGroup>
                <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
                  Projects
                </DropdownMenuLabel>
                {projects.data?.map((item) => (
                  <DropdownMenuItem
                    key={item.id}
                    render={
                      <Link
                        to={samePageOn(
                          pathname,
                          workspaceId,
                          projectId,
                          item.id,
                        )}
                      />
                    }
                  >
                    <span className="truncate">{item.name}</span>
                    {item === pair && <Check className="ml-auto" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                render={
                  <Link to="/$workspaceId/projects" params={{ workspaceId }} />
                }
              >
                <Plus />
                All Projects
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {pair && (
            <div
              role="group"
              aria-label="Environment"
              className="flex h-6 shrink-0 items-center rounded-md border p-0.5 text-[11px]"
            >
              {(
                [
                  ["Live", pair.id],
                  ["Sandbox", pair.sandbox.id],
                ] as const
              ).map(([label, id]) => (
                <Link
                  key={label}
                  to={samePageOn(pathname, workspaceId, projectId, id)}
                  aria-current={id === projectId ? "true" : undefined}
                  className={cn(
                    "rounded px-1.5 leading-5",
                    id === projectId
                      ? label === "Sandbox"
                        ? "bg-warning-soft text-warning font-medium"
                        : "bg-live-soft text-live font-medium"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </Link>
              ))}
            </div>
          )}
          {page?.item && (
            <span className="flex min-w-0 items-center gap-2">
              <span className="text-muted-foreground">/</span>
              {page.rest && page.item.path ? (
                <HeaderCrumbs
                  parent={
                    <Link
                      to={projectHref(workspaceId, projectId, page.item.path)}
                    >
                      {page.item.title}
                    </Link>
                  }
                  title={recordTitle ?? "Details"}
                />
              ) : (
                <HeaderCrumbs title={page.item.title} />
              )}
            </span>
          )}
        </>
      )}
      {/* The search is in the sidebar; on a phone the sidebar is a drawer. */}
      {projectId && (
        <button
          type="button"
          data-search-trigger
          aria-label="Search"
          className="text-muted-foreground hover:text-foreground ml-auto grid size-7 shrink-0 place-items-center rounded-md border md:hidden"
        >
          <Search className="size-3.5" />
        </button>
      )}
    </AppHeader>
  );
}
