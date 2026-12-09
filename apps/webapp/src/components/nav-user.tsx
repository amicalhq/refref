import { Check, Settings, UserPlus, UserRound } from "lucide-react";
import { Link } from "@tanstack/react-router";
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@refref/ui/components/ui/dropdown-menu";
import { Initials, UserMenu } from "@refref/ui/components/user-menu";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { authClient } from "../lib/auth-client";
import { useWorkspaceId } from "../lib/console";
import { useSignOut } from "../lib/sign-out";

/**
 * The avatar menu: the Workspace group (the Workspace of the page, the
 * switcher when the user has more than one, Workspace settings, and Invite
 * members for an owner or admin), Account settings, the theme, and
 * sign-out. A switch opens the other Workspace's URL; this tab moves, and other tabs stay where
 * they are. There is no account switcher: core keeps one session for each
 * browser.
 */
export function NavUser() {
  const signOut = useSignOut();
  const { data: session } = authClient.useSession();
  const { data: workspaces } = authClient.useListOrganizations();

  // The Workspace of the URL, or the last-used one on an account page.
  const activeId = useWorkspaceId();
  const workspace = workspaces?.find((item) => item.id === activeId);
  // With more than one Workspace, the trigger names the one of the page.
  const switcher = workspace && workspaces && workspaces.length > 1;
  const email = session?.user.email ?? "";
  const isAdmin = useIsWorkspaceAdmin();

  return (
    <UserMenu
      name={session?.user.name ?? ""}
      email={email}
      detail={switcher ? workspace.name : email}
      onSignOut={signOut}
    >
      <DropdownMenuGroup>
        <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
          Workspace
        </DropdownMenuLabel>
        {workspace &&
          (switcher ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger
                aria-label={`Switch Workspace, current: ${workspace.name}`}
              >
                <Initials name={workspace.name} className="size-5 rounded" />
                <span className="flex-1 truncate">{workspace.name}</span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent className="min-w-56">
                {workspaces.map((item) => (
                  <DropdownMenuItem
                    key={item.id}
                    render={
                      <Link
                        to="/$workspaceId"
                        params={{ workspaceId: item.id }}
                      />
                    }
                  >
                    <Initials name={item.name} className="size-5 rounded" />
                    <span className="flex-1 truncate">{item.name}</span>
                    {item.id === activeId && <Check />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : (
            // One Workspace: its name, with nothing to switch to.
            <div className="flex items-center gap-1.5 px-1.5 py-1 text-sm">
              <Initials name={workspace.name} className="size-5 rounded" />
              <span className="truncate">{workspace.name}</span>
            </div>
          ))}
        {activeId && (
          <DropdownMenuItem
            render={
              <Link
                to="/$workspaceId/settings/general"
                params={{ workspaceId: activeId }}
              />
            }
          >
            <Settings />
            Workspace settings
          </DropdownMenuItem>
        )}
        {activeId && isAdmin && (
          <DropdownMenuItem
            render={
              <Link
                to="/$workspaceId/settings/members"
                params={{ workspaceId: activeId }}
              />
            }
          >
            <UserPlus />
            Invite members
          </DropdownMenuItem>
        )}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem render={<Link to="/settings/account/profile" />}>
          <UserRound />
          Account settings
        </DropdownMenuItem>
      </DropdownMenuGroup>
    </UserMenu>
  );
}
