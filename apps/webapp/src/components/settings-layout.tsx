import type { CSSProperties } from "react";
import {
  IconChevronLeft,
  IconKey,
  IconPalette,
  IconShieldLock,
  IconSettings,
  IconUser,
  IconUsers,
} from "@tabler/icons-react";
import { Link, Outlet, useLocation } from "@tanstack/react-router";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from "@refref/ui/components/ui/sidebar";

const sidebarItems = (workspaceId: string) =>
  [
    {
      group: "Account",
      items: [
        {
          label: "Profile",
          href: "/settings/account/profile",
          link: { to: "/settings/account/profile" },
          icon: IconUser,
        },
        {
          label: "Security",
          href: "/settings/account/security",
          link: { to: "/settings/account/security" },
          icon: IconShieldLock,
        },
        {
          label: "Appearance",
          href: "/settings/account/appearance",
          link: { to: "/settings/account/appearance" },
          icon: IconPalette,
        },
      ],
    },
    {
      group: "Workspace",
      items: [
        {
          label: "General",
          href: `/${workspaceId}/settings/general`,
          link: {
            to: "/$workspaceId/settings/general",
            params: { workspaceId },
          },
          icon: IconSettings,
        },
        {
          label: "Team",
          href: `/${workspaceId}/settings/members`,
          link: {
            to: "/$workspaceId/settings/members",
            params: { workspaceId },
          },
          icon: IconUsers,
        },
        {
          label: "API",
          href: `/${workspaceId}/settings/api-keys`,
          link: {
            to: "/$workspaceId/settings/api-keys",
            params: { workspaceId },
          },
          icon: IconKey,
        },
      ],
    },
  ] as const;

/**
 * The settings pages: the account pages, which have no Workspace, and the
 * pages of one Workspace. `workspaceId` is the Workspace
 * of the URL, or the last-used one on an account page.
 */
export function SettingsLayout({ workspaceId }: { workspaceId: string }) {
  const pathname = useLocation({ select: (location) => location.pathname });
  return (
    <SidebarProvider
      style={
        {
          "--sidebar-width": "calc(var(--spacing) * 54)",
          "--header-height": "calc(var(--spacing) * 12)",
        } as CSSProperties
      }
    >
      {/* Sidebar */}
      <Sidebar collapsible="offcanvas" variant="inset">
        <SidebarContent>
          {/* Back to app: the Workspace's default Project */}
          <SidebarMenu className="my-4">
            <SidebarMenuItem className="px-2">
              <SidebarMenuButton
                render={<Link to="/$workspaceId" params={{ workspaceId }} />}
              >
                <IconChevronLeft className="size-4" />
                Back to app
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
          {sidebarItems(workspaceId).map((group) => (
            <SidebarMenu key={group.group}>
              <SidebarGroup className="flex flex-col gap-1">
                <SidebarGroupLabel>{group.group}</SidebarGroupLabel>
                {group.items.map((item) => (
                  <SidebarMenuItem key={item.label}>
                    <SidebarMenuButton
                      tooltip={item.label}
                      isActive={pathname === item.href}
                      render={<Link {...item.link} />}
                    >
                      <item.icon />
                      <span>{item.label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarGroup>
            </SidebarMenu>
          ))}
        </SidebarContent>
      </Sidebar>

      {/* Content area */}
      <SidebarInset>
        <Outlet />
      </SidebarInset>
    </SidebarProvider>
  );
}
