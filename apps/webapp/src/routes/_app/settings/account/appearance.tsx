import { createFileRoute } from "@tanstack/react-router";
import { ChevronDown, Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@refref/ui/components/ui/button";
import { Card, CardContent } from "@refref/ui/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@refref/ui/components/ui/dropdown-menu";
import { Label } from "@refref/ui/components/ui/label";
import { Separator } from "@refref/ui/components/ui/separator";
import { ThemeSwitcher } from "@refref/ui/components/theme-switcher";

export const Route = createFileRoute("/_app/settings/account/appearance")({
  component: AppearanceSettings,
});

function AppearanceSettings() {
  // The page renders only in the browser, so the stored theme is known at
  // the first render.
  const { theme: currentTheme = "system", setTheme } = useTheme();

  return (
    <div className="flex flex-col gap-6 p-6 w-full max-w-[var(--content-max-width)] mx-auto">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Appearance</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Personalise how RefRef looks on this device
        </p>
      </div>

      <Separator />

      <div>
        {/* Theme selector */}
        <Card>
          <CardContent className="space-y-4 flex justify-between items-center">
            <div className="space-y-2">
              <Label className="text-base font-medium text-foreground">
                Theme
              </Label>
              <p className="text-xs text-muted-foreground">
                Select a colour scheme that suits you best.
              </p>
            </div>

            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="outline"
                    className="min-w-36 flex items-center justify-between"
                  />
                }
              >
                <span className="flex items-center gap-2 capitalize">
                  {currentTheme === "light" && <Sun className="size-4" />}
                  {currentTheme === "dark" && <Moon className="size-4" />}
                  {currentTheme === "system" && <Monitor className="size-4" />}
                  {currentTheme === "system" ? "System" : currentTheme}
                </span>
                <ChevronDown className="size-4 opacity-70" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onClick={() => setTheme("light")}>
                  <Sun className="mr-2 h-4 w-4" /> Light
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setTheme("dark")}>
                  <Moon className="mr-2 h-4 w-4" /> Dark
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setTheme("system")}>
                  <Monitor className="mr-2 h-4 w-4" /> System
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </CardContent>
        </Card>
      </div>

      {/* Floating dev-only theme switcher. Keeps existing behaviour */}
      <ThemeSwitcher />
    </div>
  );
}
