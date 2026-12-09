import {
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp } from "lucide-react";
import { toast } from "@refref/ui/components/toast";
import {
  contrastRatio,
  defaultBrandColor,
  defaultWidgetConfig,
  hexColorSchema,
  isHttpsUrl,
  widgetDefaultLauncherText,
  widgetDefaultTitle,
  widgetSharePlatforms,
  widgetThemeTokens,
  type ProgramConfigV1Type,
  type WidgetBrand,
  type WidgetConfigType,
  type WidgetLauncher,
  type WidgetTheme,
} from "@refref/types";
import type { WidgetOffer } from "@refref/api-contracts/v1";
import {
  ReferralWidgetPreview,
  type PreviewView,
} from "@refref/ui/components/referral-widget/referral-widget-preview";
import { sharePlatforms } from "@refref/ui/components/referral-widget/share-buttons";
import {
  Frame,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from "@refref/ui/components/reui/frame";
import { SegmentedControl } from "@refref/ui/components/segmented-control";
import { StickySaveBarRelative } from "@refref/ui/components/sticky-save-bar";
import { Button } from "@refref/ui/components/ui/button";
import { Input } from "@refref/ui/components/ui/input";
import { Label } from "@refref/ui/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@refref/ui/components/ui/select";
import { Switch } from "@refref/ui/components/ui/switch";
import { Textarea } from "@refref/ui/components/ui/textarea";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import {
  presetOf,
  resolveWidgetTheme,
  widgetPresets,
  type WidgetScheme,
  type WidgetThemeToken,
  type WidgetTokens,
} from "@refref/ui/lib/widget-theme";
import { offerHeadline, offerTriggerText } from "@refref/ui/lib/offer";
import { cn } from "@refref/ui/lib/utils";
import { config as appConfig } from "../../lib/config";
import { importThemeCss } from "./widget-theme-import";
import {
  useConsoleMutation,
  useConsoleQuery,
  useUrlWorkspaceId,
} from "../../lib/console";
import { useProgramOffer } from "./program-offer";

interface DesignConfigProps {
  projectId: string;
  programId: string;
}

/** The labels of the select values, which the select trigger shows. */
const positionLabels: Record<WidgetLauncher["position"], string> = {
  "bottom-right": "Bottom right",
  "bottom-left": "Bottom left",
  "edge-right": "Right edge",
  "edge-left": "Left edge",
};
const mobileLabels: Record<WidgetLauncher["mobile"], string> = {
  same: "As on desktop",
  icon: "Icon only",
  hidden: "Hidden",
};
const iconLabels: Record<WidgetLauncher["icon"], string> = {
  gift: "Gift",
  heart: "Heart",
  star: "Star",
  zap: "Zap",
  none: "No icon",
};
const tokenLabels: Record<WidgetThemeToken, string> = {
  primary: "Brand (buttons)",
  "primary-foreground": "Text on brand",
  background: "Panel",
  foreground: "Text",
  muted: "Field",
  "muted-foreground": "Secondary text",
  accent: "Hover",
  "accent-foreground": "Text on hover",
  border: "Border",
  input: "Field border",
  ring: "Focus ring",
  destructive: "Error",
  success: "Success",
  launcher: "Launcher",
  "launcher-foreground": "Text on launcher",
};

/** What the preview shows: the Share tab, or a state of the Rewards tab. */
const previewViews: Record<PreviewView, string> = {
  share: "Share tab",
  list: "Rewards tab",
  empty: "No rewards yet",
};

/** A titled group of fields in the settings column. */
function Section({
  title,
  disabled = false,
  children,
}: {
  title: string;
  /** Disables the native fields of the section, as for a member. */
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="px-4 py-4">
      <h3 className="text-muted-foreground mb-3 text-[11px] font-medium tracking-wide uppercase">
        {title}
      </h3>
      <fieldset disabled={disabled} className="min-w-0 space-y-3">
        {children}
      </fieldset>
    </section>
  );
}

function Field({
  id,
  label,
  children,
}: {
  id: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-[12px]">
        {label}
      </Label>
      {children}
    </div>
  );
}

function SelectField<Value extends string>({
  id,
  label,
  value,
  labels,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: Value;
  labels: Record<Value, string>;
  disabled: boolean;
  onChange: (value: Value) => void;
}) {
  return (
    <Field id={id} label={label}>
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (next !== null) onChange(next);
        }}
        items={labels}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.entries(labels) as [Value, string][]).map(
            ([option, text]) => (
              <SelectItem key={option} value={option}>
                {text}
              </SelectItem>
            ),
          )}
        </SelectContent>
      </Select>
    </Field>
  );
}

/** A hex color with a swatch picker. */
function ColorField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    setDraft(value);
  }
  return (
    <Field id={id} label={label}>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label} picker`}
          value={hexColorSchema.safeParse(value).success ? value : "#000000"}
          onChange={(event) => onChange(event.target.value)}
          className="border-input h-9 w-10 shrink-0 cursor-pointer rounded-md border bg-transparent p-1 disabled:cursor-not-allowed"
        />
        <Input
          id={id}
          value={draft}
          spellCheck={false}
          className="font-mono"
          onChange={(event) => {
            setDraft(event.target.value);
            if (hexColorSchema.safeParse(event.target.value).success)
              onChange(event.target.value);
          }}
        />
      </div>
    </Field>
  );
}

/** The contrast pairs that the editor checks (WCAG AA, 4.5:1). */
const contrastPairs: [string, WidgetThemeToken, WidgetThemeToken][] = [
  ["Button text", "primary-foreground", "primary"],
  ["Text", "foreground", "background"],
  ["Secondary text and badge", "muted-foreground", "background"],
  ["Launcher text", "launcher-foreground", "launcher"],
];

function ContrastChecks({ tokens }: { tokens: WidgetTokens }) {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Contrast checks">
      {contrastPairs.map(([label, text, background]) => {
        const ratio = contrastRatio(tokens[text], tokens[background]);
        const passes = ratio === null || ratio >= 4.5;
        return (
          <li
            key={label}
            className={cn(
              "rounded-full border px-2 py-0.5 text-[11px]",
              passes
                ? "text-muted-foreground"
                : "border-warning/50 bg-warning-soft text-foreground",
            )}
          >
            {label}{" "}
            {ratio === null
              ? "(not checked)"
              : `${ratio.toFixed(1)}:1 ${passes ? "✓" : "· below AA"}`}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The Widget design of a Program: settings on the left, a live preview on
 * the right, and a save bar for unsaved changes. It loads lazily, because the
 * preview would push the editor over the bundle budget.
 */
export function DesignConfig({ projectId, programId }: DesignConfigProps) {
  const [widgetConfig, setWidgetConfig] =
    useState<WidgetConfigType>(defaultWidgetConfig);
  const [initialConfig, setInitialConfig] =
    useState<WidgetConfigType>(defaultWidgetConfig);

  const { data: program } = useConsoleQuery(
    "program.getById",
    { id: programId },
    projectId,
  );
  const isAdmin = useIsWorkspaceAdmin();
  const offer = useProgramOffer(projectId, programId);

  // After a save, the saved config loads again, so that a later save does
  // not start from the cached config from before this save.
  const updateConfig = useConsoleMutation("program.updateConfig", {
    projectId,
    invalidates: ["program.getById", "program.getAll"],
    onSuccess: () => {
      toast.success("Widget design saved");
      setInitialConfig(widgetConfig);
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  // Load the stored design when the Program data changes. This adjusts the
  // state during render, not in an effect.
  const [loadedConfig, setLoadedConfig] =
    useState<ProgramConfigV1Type | null>();
  if (program?.config !== loadedConfig) {
    setLoadedConfig(program?.config);
    if (program?.config) {
      setWidgetConfig(program.config.widgetConfig);
      setInitialConfig(program.config.widgetConfig);
    }
  }

  const isDirty =
    JSON.stringify(widgetConfig) !== JSON.stringify(initialConfig);
  const readOnly = isAdmin !== true;

  const handleSave = () => {
    if (!program?.config) {
      toast.error("Program configuration not found");
      return;
    }
    // The landing page is a Program setting; the design keeps it as stored.
    // `mutate`, not `mutateAsync`: `onError` reports a failure, and nothing
    // awaits the save.
    updateConfig.mutate({
      id: programId,
      config: { ...program.config, widgetConfig },
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <WidgetDesigner
        config={widgetConfig}
        onConfig={setWidgetConfig}
        readOnly={readOnly}
        projectId={projectId}
        offer={offer}
      />

      <StickySaveBarRelative
        className="bottom-3 rounded-xl border shadow-lg"
        isDirty={isDirty && isAdmin === true}
        onSave={handleSave}
        onDiscard={() => setWidgetConfig(initialConfig)}
        isSaving={updateConfig.isPending}
        saveText="Save design changes"
        message="You have unsaved design changes"
      />
    </div>
  );
}

// A sample on the redirect service of this build.
const sampleLink = `${appConfig.referURL}/<ref_code>`;

type ThemeLevel = "basic" | "advanced" | "import";

const overrideCount = (overrides: WidgetTheme["overrides"]) =>
  Object.keys(overrides.light).length + Object.keys(overrides.dark).length;

/**
 * The theme in three levels that write the same `theme`:
 * Basic (presets and a few controls), Advanced (every token), and Import
 * (pasted CSS variables).
 */
function ThemeEditor({
  theme,
  onTheme,
  scheme,
  onScheme,
  readOnly,
  projectColor,
  brandLink,
}: {
  theme: WidgetTheme;
  onTheme: (theme: Partial<WidgetTheme>) => void;
  scheme: WidgetScheme;
  onScheme: (scheme: WidgetScheme) => void;
  readOnly: boolean;
  /** The Project's brand color, which the theme can override. */
  projectColor: string;
  /** The link to the Project's Brand settings. */
  brandLink: ReactNode;
}) {
  const [level, setLevel] = useState<ThemeLevel>("basic");
  const [css, setCss] = useState("");
  const [imported, setImported] = useState<string>();
  const preset = presetOf(theme.preset);
  const custom =
    (preset.brandColor ?? undefined) !== theme.brandColor ||
    preset.radius !== theme.radius ||
    overrideCount(theme.overrides) > 0;
  const tokens = resolveWidgetTheme(theme, scheme, projectColor);

  return (
    <div className="space-y-4">
      <SegmentedControl
        label="Theme level"
        value={level}
        options={[
          { value: "basic", label: "Basic" },
          { value: "advanced", label: "Advanced" },
          { value: "import", label: "Import" },
        ]}
        onChange={setLevel}
      />

      {level === "basic" && (
        <fieldset disabled={readOnly} className="space-y-4">
          <div className="grid gap-1.5">
            <span className="text-[12px] font-medium">
              Preset
              {custom && (
                <span className="text-muted-foreground font-normal">
                  {" "}
                  · Custom, from {preset.label}
                </span>
              )}
            </span>
            <div className="grid grid-cols-2 gap-1.5 min-[480px]:grid-cols-4">
              {widgetPresets.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={option.id === theme.preset && !custom}
                  onClick={() =>
                    onTheme({
                      preset: option.id,
                      brandColor: option.brandColor ?? undefined,
                      radius: option.radius,
                      overrides: { light: {}, dark: {} },
                    })
                  }
                  className="hover:bg-muted aria-pressed:border-primary aria-pressed:ring-primary/30 flex items-center gap-2 rounded-md border px-2 py-1.5 text-left text-[12px] aria-pressed:ring-2"
                >
                  <span
                    className="size-3.5 shrink-0 rounded-full border border-black/10"
                    style={{
                      backgroundColor: option.brandColor ?? projectColor,
                    }}
                  />
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-2">
            <label className="flex items-center gap-2.5 text-[12px] font-medium">
              <Switch
                size="sm"
                checked={theme.brandColor === undefined}
                onCheckedChange={(useProject) =>
                  onTheme({ brandColor: useProject ? undefined : projectColor })
                }
              />
              Use the Project&apos;s brand color
            </label>
            {theme.brandColor === undefined ? (
              <p className="text-muted-foreground flex items-center gap-2 text-[12px]">
                <span
                  className="size-3.5 shrink-0 rounded-full border border-black/10"
                  style={{ backgroundColor: projectColor }}
                />
                <span className="font-mono">{projectColor}</span>
                <span>· {brandLink}</span>
              </p>
            ) : (
              <ColorField
                id="brandColor"
                label="Brand color of this Widget"
                value={theme.brandColor}
                onChange={(brandColor) => onTheme({ brandColor })}
              />
            )}
          </div>
          <Field id="radius" label={`Corner radius: ${theme.radius}px`}>
            <input
              id="radius"
              type="range"
              min={0}
              max={28}
              value={theme.radius}
              onChange={(event) =>
                onTheme({ radius: Number(event.target.value) })
              }
              className="accent-primary w-full"
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <span className="text-[12px] font-medium">Light or dark</span>
              <SegmentedControl
                label="Light or dark"
                value={theme.mode}
                options={[
                  { value: "auto", label: "Match page" },
                  { value: "light", label: "Light" },
                  { value: "dark", label: "Dark" },
                ]}
                onChange={(mode) => onTheme({ mode })}
              />
            </div>
            <div className="grid gap-1.5">
              <span className="text-[12px] font-medium">Font</span>
              <SegmentedControl
                label="Font"
                value={theme.font}
                options={[
                  { value: "inherit", label: "App's font" },
                  { value: "system", label: "System" },
                ]}
                onChange={(font) => onTheme({ font })}
              />
            </div>
          </div>
          <div className="grid gap-1.5">
            <span className="text-[12px] font-medium">Size</span>
            <SegmentedControl
              label="Size"
              value={theme.density}
              options={[
                { value: "compact", label: "Compact" },
                { value: "default", label: "Default" },
                { value: "comfortable", label: "Comfortable" },
              ]}
              onChange={(density) => onTheme({ density })}
            />
          </div>
        </fieldset>
      )}

      {level === "advanced" && (
        <fieldset disabled={readOnly} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SegmentedControl
              label="Tokens"
              value={scheme}
              options={[
                { value: "light", label: "Light tokens" },
                { value: "dark", label: "Dark tokens" },
              ]}
              onChange={onScheme}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onTheme({ overrides: { light: {}, dark: {} } })}
            >
              Reset to preset
            </Button>
          </div>
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            {widgetThemeTokens.map((token) => {
              const overridden = theme.overrides[scheme][token] !== undefined;
              return (
                <ColorField
                  key={`${scheme}-${token}`}
                  id={`token-${token}`}
                  label={`${tokenLabels[token]}${overridden ? " •" : ""}`}
                  value={tokens[token]}
                  onChange={(value) =>
                    onTheme({
                      overrides: {
                        ...theme.overrides,
                        [scheme]: {
                          ...theme.overrides[scheme],
                          [token]: value,
                        },
                      },
                    })
                  }
                />
              );
            })}
          </div>
          <p className="text-muted-foreground text-[12px]">
            A dot marks a value that you changed. Values follow the preset and
            the brand color until you change them.
          </p>
        </fieldset>
      )}

      {level === "import" && (
        <fieldset disabled={readOnly} className="space-y-3">
          <Field id="themeCss" label="CSS variables">
            <Textarea
              id="themeCss"
              rows={8}
              spellCheck={false}
              className="font-mono text-[12px]"
              placeholder={
                ":root {\n  --primary: oklch(0.55 0.18 40);\n  --radius: 0.625rem;\n}\n.dark {\n  --primary: oklch(0.7 0.16 45);\n}"
              }
              value={css}
              onChange={(event) => setCss(event.target.value)}
            />
          </Field>
          <p className="text-muted-foreground text-[12px]">
            Paste the <code>:root</code> and <code>.dark</code> blocks of your
            app&apos;s <code>globals.css</code> or of a theme generator. The
            Widget takes its colors and <code>--radius</code>.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              size="sm"
              disabled={!css.trim()}
              onClick={() => {
                const result = importThemeCss(css);
                const count = overrideCount(result.overrides);
                if (count === 0) {
                  setImported(
                    "No Widget colors found. Paste a :root or .dark block.",
                  );
                  return;
                }
                onTheme({
                  overrides: result.overrides,
                  ...(result.radius !== undefined && { radius: result.radius }),
                });
                setImported(
                  [
                    `Took ${count} ${count === 1 ? "color" : "colors"}${result.radius !== undefined ? " and the radius" : ""}.`,
                    result.invalid.length > 0 &&
                      `Not a supported color: ${result.invalid.join(", ")}.`,
                    result.ignored.length > 0 &&
                      `Not used by the Widget: ${result.ignored.join(", ")}.`,
                  ]
                    .filter(Boolean)
                    .join(" "),
                );
              }}
            >
              Import theme
            </Button>
            {imported && (
              <p role="status" className="text-muted-foreground text-[12px]">
                {imported}
              </p>
            )}
          </div>
        </fieldset>
      )}

      <ContrastChecks tokens={tokens} />
    </div>
  );
}

/** The share buttons in their order, with a switch and arrows for each. */
function PlatformList({
  platforms,
  onPlatforms,
  readOnly,
}: {
  platforms: WidgetConfigType["share"]["platforms"];
  onPlatforms: (platforms: WidgetConfigType["share"]["platforms"]) => void;
  readOnly: boolean;
}) {
  const rows = [
    ...platforms,
    ...widgetSharePlatforms.filter((platform) => !platforms.includes(platform)),
  ];
  const move = (index: number, by: -1 | 1) => {
    const next = [...platforms];
    const [item] = next.splice(index, 1);
    if (item) next.splice(index + by, 0, item);
    onPlatforms(next);
  };
  return (
    <ul className="divide-y rounded-lg border">
      {rows.map((platform) => {
        const index = platforms.indexOf(platform);
        const on = index >= 0;
        const { name, phoneOnly, linkOnly } = sharePlatforms[platform];
        return (
          <li key={platform} className="flex items-center gap-3 px-3 py-1.5">
            <Switch
              size="sm"
              disabled={readOnly}
              checked={on}
              aria-label={name}
              onCheckedChange={(checked) =>
                onPlatforms(
                  checked
                    ? [...platforms, platform]
                    : platforms.filter((item) => item !== platform),
                )
              }
            />
            <span className="flex-1 text-[13px]">
              {name}
              {(phoneOnly || linkOnly) && (
                <span className="text-muted-foreground text-[12px]">
                  {" "}
                  · {phoneOnly ? "phones only" : "links only"}
                </span>
              )}
            </span>
            {on && (
              <span className="flex gap-0.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={readOnly || index === 0}
                  aria-label={`Move ${name} up`}
                  onClick={() => move(index, -1)}
                >
                  <ArrowUp aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={readOnly || index === platforms.length - 1}
                  aria-label={`Move ${name} down`}
                  onClick={() => move(index, 1)}
                >
                  <ArrowDown aria-hidden="true" />
                </Button>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The Widget design fields with a live preview of the production Widget:
 * theme, launcher, copy, sharing, and branding. Controlled, so the Program
 * editor and the new Program setup share it.
 */
export function WidgetDesigner({
  config: widgetConfig,
  onConfig,
  readOnly = false,
  projectId,
  offer = null,
}: {
  config: WidgetConfigType;
  onConfig: Dispatch<SetStateAction<WidgetConfigType>>;
  readOnly?: boolean;
  projectId: string;
  /** The offer of the Program's rules, null while unknown. */
  offer?: WidgetOffer | null;
}) {
  const [view, setView] = useState<PreviewView>("share");
  // An empty headline or launcher text: the Widget writes it from the rules.
  const offerTitle = (offer && offerHeadline(offer)) ?? widgetDefaultTitle;
  const offerText =
    (offer && offerTriggerText(offer)) ?? widgetDefaultLauncherText;
  // The name, logos, and color come from the Project.
  const { data: project } = useConsoleQuery("project.get", {}, projectId);
  const workspaceId = useUrlWorkspaceId();
  const brand: WidgetBrand = {
    name: project?.name ?? "",
    logoUrl: project?.logo ?? null,
    logoDarkUrl: project?.logoDark ?? null,
    iconUrl: project?.icon ?? null,
    color: project?.brandColor ?? null,
  };
  const brandLink = (
    <Link
      to="/$workspaceId/$projectId/settings/general"
      hash="brand"
      params={{ workspaceId, projectId }}
      className="text-foreground underline underline-offset-2"
    >
      edit the brand
    </Link>
  );
  const [scheme, setScheme] = useState<WidgetScheme>(
    widgetConfig.theme.mode === "dark" ? "dark" : "light",
  );
  const update = (updates: Partial<WidgetConfigType>) =>
    onConfig((current) => ({ ...current, ...updates }));
  const updateLauncher = (updates: Partial<WidgetLauncher>) =>
    onConfig((current) => ({
      ...current,
      launcher: { ...current.launcher, ...updates },
    }));
  const termsInvalid = Boolean(
    widgetConfig.termsUrl && !isHttpsUrl(widgetConfig.termsUrl),
  );
  const previewScheme =
    widgetConfig.theme.mode === "auto" ? scheme : widgetConfig.theme.mode;

  return (
    <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Frame spacing="sm">
        <FrameHeader>
          <FrameTitle className="text-[13px] font-medium">
            How does the Widget look?
          </FrameTitle>
        </FrameHeader>
        <FramePanel className="divide-y p-0">
          <Section title="Theme">
            <ThemeEditor
              theme={widgetConfig.theme}
              onTheme={(theme) =>
                onConfig((current) => ({
                  ...current,
                  theme: { ...current.theme, ...theme },
                }))
              }
              scheme={previewScheme}
              onScheme={setScheme}
              readOnly={readOnly}
              projectColor={brand.color ?? defaultBrandColor}
              brandLink={brandLink}
            />
          </Section>
          <Section title="Launcher" disabled={readOnly}>
            <div className="grid gap-1.5">
              <span className="text-[12px] font-medium">Style</span>
              <SegmentedControl
                label="Launcher style"
                value={widgetConfig.launcher.style}
                options={[
                  { value: "pill", label: "Pill" },
                  { value: "icon", label: "Icon" },
                  { value: "tab", label: "Edge tab" },
                  { value: "none", label: "None" },
                ]}
                onChange={(style) => updateLauncher({ style })}
              />
              {widgetConfig.launcher.style === "none" && (
                <p className="text-muted-foreground text-[12px]">
                  Any element of your app with a <code>data-refref-open</code>{" "}
                  attribute opens the Widget, as does <code>RefRef.open()</code>
                  .
                </p>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field id="launcherText" label="Text">
                <Input
                  id="launcherText"
                  maxLength={40}
                  value={widgetConfig.launcher.text}
                  onChange={(event) =>
                    updateLauncher({ text: event.target.value })
                  }
                  placeholder={offerText}
                />
              </Field>
              <SelectField
                id="launcherIcon"
                label="Icon"
                value={widgetConfig.launcher.icon}
                labels={iconLabels}
                disabled={readOnly}
                onChange={(icon) => updateLauncher({ icon })}
              />
              <SelectField
                id="launcherPosition"
                label="Position"
                value={widgetConfig.launcher.position}
                labels={positionLabels}
                disabled={readOnly}
                onChange={(position) => updateLauncher({ position })}
              />
              <SelectField
                id="launcherMobile"
                label="On phones"
                value={widgetConfig.launcher.mobile}
                labels={mobileLabels}
                disabled={readOnly}
                onChange={(mobile) => updateLauncher({ mobile })}
              />
              {(
                [
                  ["offsetX", "Distance from the side (px)"],
                  ["offsetY", "Distance from the bottom (px)"],
                ] as const
              ).map(([key, label]) => (
                <Field key={key} id={key} label={label}>
                  <Input
                    id={key}
                    type="number"
                    min={0}
                    max={200}
                    value={widgetConfig.launcher[key]}
                    onChange={(event) =>
                      updateLauncher({
                        [key]: Math.min(
                          200,
                          Math.max(0, Math.round(Number(event.target.value))),
                        ),
                      })
                    }
                  />
                </Field>
              ))}
            </div>
            <div className="grid gap-1.5">
              <span className="text-[12px] font-medium">Size</span>
              <SegmentedControl
                label="Launcher size"
                value={widgetConfig.launcher.size}
                options={[
                  { value: "sm", label: "Small" },
                  { value: "md", label: "Medium" },
                  { value: "lg", label: "Large" },
                ]}
                onChange={(size) => updateLauncher({ size })}
              />
            </div>
          </Section>
          <Section title="Content" disabled={readOnly}>
            <Field id="title" label="Headline">
              <Input
                id="title"
                value={widgetConfig.title}
                onChange={(e) => update({ title: e.target.value })}
                placeholder={offerTitle}
              />
            </Field>
            <p className="text-muted-foreground -mt-1 text-[12px]">
              Leave the headline or the launcher text empty, and the Widget
              writes it from your rules.
            </p>
            <Field id="subtitle" label="Description">
              <Textarea
                id="subtitle"
                value={widgetConfig.subtitle}
                onChange={(e) => update({ subtitle: e.target.value })}
                placeholder="Share your referral link and earn rewards..."
                rows={2}
              />
            </Field>
            <p className="text-muted-foreground text-[12px]">
              The name and logo are the Project&apos;s: {brandLink}.
            </p>
            <label className="flex items-center gap-3 text-[13px]">
              <Switch
                size="sm"
                checked={widgetConfig.showRefereeNames}
                onCheckedChange={(showRefereeNames) =>
                  update({ showRefereeNames })
                }
              />
              Show friends by first name and initial on the Rewards tab
            </label>
          </Section>
          <Section title="How it works" disabled={readOnly}>
            <p className="text-muted-foreground -mt-1 text-[12px]">
              The help button of the Widget shows the steps from your rules,
              then these notes and the terms link.
            </p>
            <Field id="helpText" label="Your notes">
              <Textarea
                id="helpText"
                maxLength={1000}
                value={widgetConfig.helpText ?? ""}
                onChange={(e) => update({ helpText: e.target.value })}
                placeholder="Rewards are paid 30 days after your friend's first purchase."
                rows={3}
              />
            </Field>
            <Field id="termsUrl" label="Program terms link">
              <Input
                id="termsUrl"
                type="url"
                maxLength={500}
                value={widgetConfig.termsUrl ?? ""}
                onChange={(e) => update({ termsUrl: e.target.value.trim() })}
                placeholder="https://example.com/referral-terms"
                aria-invalid={termsInvalid || undefined}
              />
            </Field>
            {termsInvalid && (
              <p className="text-destructive -mt-1 text-[12px]">
                Enter a link that starts with https://.
              </p>
            )}
          </Section>
          <Section title="Sharing" disabled={readOnly}>
            <Field id="shareMessage" label="Share message">
              <Textarea
                id="shareMessage"
                value={widgetConfig.shareMessage}
                onChange={(e) => update({ shareMessage: e.target.value })}
                placeholder="Join me on {productName} and get a reward!"
                rows={2}
              />
            </Field>
            <div className="grid gap-1.5">
              <span className="text-[12px] font-medium">Icons</span>
              <SegmentedControl
                label="Share icons"
                value={widgetConfig.share.iconStyle}
                options={[
                  { value: "mono", label: "Monochrome" },
                  { value: "color", label: "Colored" },
                ]}
                onChange={(iconStyle) =>
                  update({ share: { ...widgetConfig.share, iconStyle } })
                }
              />
            </div>
            <PlatformList
              platforms={widgetConfig.share.platforms}
              readOnly={readOnly}
              onPlatforms={(platforms) =>
                update({ share: { ...widgetConfig.share, platforms } })
              }
            />
            <p className="text-muted-foreground text-[12px]">
              The Widget shows six buttons in a row; &ldquo;More&rdquo; shows
              the rest. On phones the first button opens the phone&apos;s own
              share sheet.
            </p>
          </Section>
          <Section title="Branding">
            <label className="flex items-center gap-3 text-[13px]">
              <Switch
                size="sm"
                disabled={readOnly}
                checked={widgetConfig.showBadge}
                onCheckedChange={(showBadge) => update({ showBadge })}
              />
              Show &ldquo;Powered by RefRef&rdquo; on the Widget
            </label>
          </Section>
        </FramePanel>
      </Frame>

      <Frame spacing="sm" className="lg:sticky lg:top-0">
        <FrameHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <FrameTitle className="text-[13px] font-medium">Preview</FrameTitle>
          <Select
            value={view}
            onValueChange={(next) => {
              if (next !== null) setView(next);
            }}
            items={previewViews}
          >
            <SelectTrigger
              aria-label="Preview content"
              size="sm"
              className="w-40"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.entries(previewViews) as [PreviewView, string][]).map(
                ([option, text]) => (
                  <SelectItem key={option} value={option}>
                    {text}
                  </SelectItem>
                ),
              )}
            </SelectContent>
          </Select>
          <SegmentedControl
            label="Preview scheme"
            value={previewScheme}
            options={[
              {
                value: "light",
                label: "Light",
                disabled: widgetConfig.theme.mode === "dark",
              },
              {
                value: "dark",
                label: "Dark",
                disabled: widgetConfig.theme.mode === "light",
              },
            ]}
            onChange={setScheme}
          />
        </FrameHeader>
        <FramePanel
          className={cn(
            // A stand-in host page, lighter than a dark panel and darker
            // than a light one, so the panel's edge shows in both.
            "grid min-h-[28rem] place-items-center p-6 [background-size:16px_16px]",
            previewScheme === "dark"
              ? "bg-[#2b2b31] [background-image:radial-gradient(rgb(255_255_255/0.09)_1px,transparent_1px)]"
              : "bg-zinc-100 [background-image:radial-gradient(rgb(0_0_0/0.09)_1px,transparent_1px)]",
          )}
        >
          <ReferralWidgetPreview
            // A sample link: each participant gets their own at init.
            config={{ ...widgetConfig, referralLink: sampleLink }}
            brand={brand}
            scheme={previewScheme}
            showBranding={widgetConfig.showBadge}
            offer={offer}
            view={view}
            onView={setView}
          />
        </FramePanel>
      </Frame>
    </div>
  );
}
