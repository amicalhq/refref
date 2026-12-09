import type { ReactNode } from "react";
import { ChevronsUpDown, LogOut, Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { initialsOf } from "@refref/ui/components/cells";
import { Avatar, AvatarFallback } from "@refref/ui/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@refref/ui/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@refref/ui/components/ui/sidebar";
import { cn } from "@refref/ui/lib/utils";

const themes = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const;

/** The initials of a name in a square avatar. */
export function Initials({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  return (
    // Decorative: the name next to it names the control.
    <Avatar
      aria-hidden
      className={cn("size-8 rounded-lg after:rounded-lg", className)}
    >
      <AvatarFallback className="rounded-lg text-xs font-semibold">
        {initialsOf(name)}
      </AvatarFallback>
    </Avatar>
  );
}

/** The initials and the name of the user, over `detail`. */
function Identity({ name, detail }: { name: string; detail: string }) {
  return (
    <>
      <Initials name={name} />
      <div className="grid flex-1 text-left text-sm leading-tight">
        <span className="text-foreground truncate font-medium">{name}</span>
        <span className="text-muted-foreground truncate text-xs">{detail}</span>
      </div>
    </>
  );
}

/**
 * Light, dark, or the system theme, in one row of the menu: radio items of
 * the menu, so the arrow keys reach them, and a choice keeps the menu open.
 */
function ThemeRow() {
  const { theme, setTheme } = useTheme();
  return (
    <div className="flex items-center justify-between gap-2 px-1.5 py-1 text-sm">
      <span aria-hidden>Theme</span>
      <DropdownMenuRadioGroup
        aria-label="Theme"
        value={theme}
        onValueChange={(value: string) => setTheme(value)}
        className="bg-muted flex items-center gap-0.5 rounded-md p-0.5"
      >
        {themes.map(({ value, label, icon: Icon }) => (
          <DropdownMenuRadioItem
            key={value}
            value={value}
            aria-label={label}
            title={label}
            className="text-muted-foreground data-checked:bg-background data-checked:text-foreground grid size-6 place-items-center rounded p-0 data-checked:shadow-xs data-checked:ring-1 data-checked:ring-border [&>[data-slot=dropdown-menu-radio-item-indicator]]:hidden"
          >
            <Icon className="size-3.5" />
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </div>
  );
}

/**
 * The avatar menu at the foot of the sidebar: the user's initials, name, and
 * email. The menu repeats them, then holds `children` (the settings and
 * switchers of the app), the theme, and sign-out. A blank name shows the part
 * of the email before the @.
 */
export function UserMenu({
  name,
  email,
  detail = email,
  onSignOut,
  children,
}: {
  name: string;
  email: string;
  /** The second line of the trigger, such as the Workspace; the email by default. */
  detail?: string;
  onSignOut: () => void;
  children?: ReactNode;
}) {
  const { isMobile } = useSidebar();
  const shown = name.trim() || email.split("@")[0] || "User";
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <SidebarMenuButton
                size="lg"
                className="data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground"
              />
            }
          >
            <Identity name={shown} detail={detail} />
            <ChevronsUpDown className="ml-auto size-4 opacity-50" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-64 max-w-[calc(100vw-2rem)]"
            side={isMobile ? "bottom" : "right"}
            align="end"
            sideOffset={8}
          >
            <DropdownMenuGroup>
              <DropdownMenuLabel className="p-0 font-normal">
                <div className="flex items-center gap-2 px-1.5 py-1.5">
                  <Identity name={shown} detail={email} />
                </div>
              </DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            {children}
            {children && <DropdownMenuSeparator />}
            <ThemeRow />
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={onSignOut}>
              <LogOut />
              Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
