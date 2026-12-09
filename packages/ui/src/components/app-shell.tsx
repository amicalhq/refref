import type {
  ComponentType,
  CSSProperties,
  ReactElement,
  ReactNode,
} from "react";
import { ThemeProvider } from "next-themes";
import { Separator } from "@refref/ui/components/ui/separator";
import {
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@refref/ui/components/ui/sidebar";

/**
 * The frame of a signed-in app page: the sidebar at the left, and the page,
 * with its header first, in the inset at the right. `sidebar` is a
 * `Sidebar` with `variant="inset"`.
 */
export function AppShell({
  sidebar,
  children,
}: {
  sidebar: ReactNode;
  children: ReactNode;
}) {
  return (
    <SidebarProvider
      style={
        {
          "--sidebar-width": "calc(var(--spacing) * 56)",
          "--header-height": "calc(var(--spacing) * 12)",
        } as CSSProperties
      }
    >
      {sidebar}
      <SidebarInset
        className="overflow-auto"
        style={{
          height: "calc(100vh - var(--spacing) * 4)",
        }}
      >
        {children}
      </SidebarInset>
    </SidebarProvider>
  );
}

/**
 * The top of the sidebar: the logo, which opens `home`, with the collapse
 * button beside it. Collapsed, the sidebar is a rail of icons, and the
 * button sits below the logo.
 */
export function SidebarBrand({ home }: { home: ReactElement }) {
  return (
    <SidebarHeader className="flex-row items-center gap-1 group-data-[collapsible=icon]:flex-col">
      <SidebarMenu className="min-w-0 flex-1">
        <SidebarMenuItem>
          <SidebarMenuButton
            tooltip="Home"
            className="data-[slot=sidebar-menu-button]:!p-1.5"
            render={home}
          >
            <img
              src="/logo.svg"
              width={20}
              height={20}
              alt=""
              className="shrink-0"
            />
            <span className="font-logo text-xl font-light">RefRef</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
      <SidebarTrigger
        aria-label="Collapse or expand the sidebar"
        className="text-muted-foreground hover:text-foreground shrink-0"
      />
    </SidebarHeader>
  );
}

/**
 * The header of a page in the shell: one sticky row with the breadcrumb and
 * the controls of the page. On a phone the sidebar is a drawer, so its
 * button stays here.
 */
export function AppHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="bg-background/95 supports-[backdrop-filter]:bg-background/70 sticky top-0 z-10 rounded-t-xl backdrop-blur">
      <div className="flex h-11 min-w-0 items-center gap-2 border-b px-4 text-[13px]">
        <SidebarTrigger className="-ml-1 md:hidden" />
        <Separator
          orientation="vertical"
          className="mr-1 data-vertical:h-4 data-vertical:self-center md:hidden"
        />
        {children}
      </div>
    </header>
  );
}

/**
 * One page of the sidebar: its icon and name, with the name as a tooltip
 * when the sidebar is collapsed. `render` is the link of the page.
 */
export function SidebarNavItem({
  title,
  icon: Icon,
  isActive,
  render,
}: {
  title: string;
  icon: ComponentType;
  isActive: boolean;
  render: ReactElement;
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        tooltip={title}
        isActive={isActive}
        className="h-7 text-[13px]"
        render={render}
      >
        <Icon />
        <span>{title}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/**
 * The breadcrumb of the header: the page, or the link of its parent page and
 * the title of a record. The crumbs give way first, so the header controls
 * stay in view; on a phone a record shows only its own title.
 */
export function HeaderCrumbs({
  parent,
  title,
}: {
  parent?: ReactNode;
  title: ReactNode;
}) {
  if (parent === undefined)
    return <span className="min-w-0 truncate font-medium">{title}</span>;
  return (
    <>
      <span className="text-muted-foreground hover:text-foreground hidden shrink-0 sm:inline">
        {parent}
      </span>
      <span className="text-muted-foreground hidden sm:inline">/</span>
      <span className="max-w-64 min-w-0 truncate font-medium">{title}</span>
    </>
  );
}

/**
 * The theme of an app: light, dark, or the system, as a class on the root
 * element, stored under "theme". The script in the `index.html` of each app
 * reads the same key before the first paint.
 */
export function AppThemeProvider({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
    >
      {children}
    </ThemeProvider>
  );
}
