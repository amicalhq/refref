import { useState, type ReactNode } from "react";
import {
  Banknote,
  Gift,
  Percent,
  Plus,
  Repeat,
  Search,
  Share2,
  Flame,
} from "lucide-react";
import { programKinds, type ProgramKind } from "@refref/types";
import { SegmentedControl } from "@refref/ui/components/segmented-control";
import { Badge } from "@refref/ui/components/ui/badge";
import { Button } from "@refref/ui/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@refref/ui/components/ui/input-group";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@refref/ui/components/ui/sheet";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { cn } from "@refref/ui/lib/utils";
import { BrandLogo, ExampleApps } from "./brand-logo";
import { kindLabels } from "./program-model";
import {
  accentOf,
  draftSentence,
  rewardChips,
  rulesFromTemplate,
  type ProgramTemplate,
  type TemplateAccent,
} from "./template-model";

/** The tile of each reward type: an icon on its chart colour. */
const accents: Record<
  TemplateAccent,
  { icon: ReactNode; tile: string; label: string }
> = {
  credit: {
    icon: <Gift />,
    tile: "bg-chart-1/15 text-chart-1",
    label: "Account credit",
  },
  discount: {
    icon: <Percent />,
    tile: "bg-chart-2/15 text-chart-2",
    label: "Discount",
  },
  cash: {
    icon: <Banknote />,
    tile: "bg-chart-3/15 text-chart-3",
    label: "Cash",
  },
  share: {
    icon: <Repeat />,
    tile: "bg-info-soft text-info",
    label: "Revenue share",
  },
};

/** What the operator wants referrals to drive; it filters the templates. */
type Goal = "any" | "signups" | "purchases" | "recurring" | "repeat";

/** The Program types; it filters the templates. */
type KindFilter = "any" | ProgramKind;
const kindFilters: { value: KindFilter; label: string }[] = [
  { value: "any", label: "All types" },
  ...programKinds.map((value) => ({ value, label: kindLabels[value] })),
];
/** A repeat-purchase goal fits loyalty only; the other goals fit referrers. */
const goalFits = (goal: Goal, kind: ProgramKind) =>
  goal === "any" || (goal === "repeat") === (kind === "loyalty");

/** Who takes part in a Program of each kind, on its "Start from scratch" card. */
const kindPitches: Record<ProgramKind, string> = {
  referral: "Customers invite friends from your app with the Widget.",
  loyalty: "Members earn rewards for their own purchases and actions.",
};

const goals: { value: Goal; label: string }[] = [
  { value: "any", label: "Any goal" },
  { value: "signups", label: "Signups" },
  { value: "purchases", label: "First purchases" },
  { value: "recurring", label: "Recurring revenue" },
  { value: "repeat", label: "Repeat purchases" },
];

/** The goals a template serves, from its rules. */
function goalsOf(template: ProgramTemplate): Goal[] {
  if (template.kind === "loyalty") return ["repeat"];
  const found = new Set<Goal>();
  for (const rule of template.rules) {
    if (rule.eventType === "signup") found.add("signups");
    else if (rule.terms.durationMode === "once") found.add("purchases");
    else found.add("recurring");
  }
  return [...found];
}

/**
 * The start of a new Program: ready-made templates as cards, with filters by
 * type, goal, and industry and a search, and a "Start from scratch" card for
 * each type. A card
 * opens its details; "Use template" calls `onUse`.
 */
export function TemplateGallery({
  templates,
  isLoading,
  error,
  onRetry,
  onUse,
  onScratch,
}: {
  templates: ProgramTemplate[] | undefined;
  isLoading: boolean;
  /** The templates failed to load; "Start from scratch" still works. */
  error: Error | null;
  onRetry: () => void;
  onUse: (template: ProgramTemplate) => void;
  onScratch: (kind: ProgramKind) => void;
}) {
  const [kind, setKind] = useState<KindFilter>("any");
  const [goal, setGoal] = useState<Goal>("any");
  const [category, setCategory] = useState<string | null>(null);
  const [needle, setNeedle] = useState("");
  const [open, setOpen] = useState<ProgramTemplate | null>(null);

  const categories = [
    ...new Set((templates ?? []).flatMap((template) => template.categories)),
  ].sort();
  const text = needle.trim().toLowerCase();
  const shown = (templates ?? [])
    .filter(
      (template) =>
        (kind === "any" || template.kind === kind) &&
        (goal === "any" || goalsOf(template).includes(goal)) &&
        (category === null || template.categories.includes(category)) &&
        (!text ||
          [
            template.name,
            template.pitch,
            ...template.categories,
            ...template.examples,
          ].some((value) => value.toLowerCase().includes(text))),
    )
    // Popular first, then by name, so the gallery reads the same each time.
    .sort(
      (a, b) =>
        Number(b.popular) - Number(a.popular) || a.name.localeCompare(b.name),
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="h-8 w-64 max-w-full">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Search templates"
            placeholder="Search templates"
            value={needle}
            onChange={(event) => setNeedle(event.target.value)}
            className="text-[13px]"
          />
        </InputGroup>
        {/* On a phone the filters scroll sideways rather than wrap. */}
        <div data-scroll-x className="max-w-full overflow-x-auto">
          <SegmentedControl
            label="Program type"
            value={kind}
            options={kindFilters}
            onChange={setKind}
          />
        </div>
        <div data-scroll-x className="max-w-full overflow-x-auto">
          <SegmentedControl
            label="What should it drive?"
            value={goal}
            options={goals}
            onChange={setGoal}
          />
        </div>
        <div
          role="group"
          aria-label="Industry"
          className="flex flex-wrap items-center gap-1.5"
        >
          {categories.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={category === item}
              onClick={() => setCategory(category === item ? null : item)}
              className={cn(
                "h-7 rounded-full border px-2.5 text-[12px] transition-colors",
                category === item
                  ? "border-foreground bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground hover:border-foreground/40",
              )}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {isLoading
          ? Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-56 rounded-xl" />
            ))
          : shown.map((template) => (
              <TemplateCard
                key={template.id}
                template={template}
                onOpen={() => setOpen(template)}
              />
            ))}
        {!isLoading && error && (
          <div
            role="alert"
            className="col-span-full flex flex-wrap items-center justify-center gap-3 rounded-xl border border-dashed p-6 text-center text-[13px]"
          >
            <span title={error.message}>
              Templates could not load. You can still start from scratch.
            </span>
            <Button size="sm" variant="outline" onClick={onRetry}>
              Try again
            </Button>
          </div>
        )}
        {!isLoading && !error && shown.length === 0 && (
          <p className="text-muted-foreground col-span-full rounded-xl border border-dashed p-6 text-center text-[13px]">
            No template matches. Clear the filters, or start from scratch.
          </p>
        )}
        {programKinds
          .filter(
            (scratch) =>
              (kind === "any" || kind === scratch) && goalFits(goal, scratch),
          )
          .map((scratch) => (
            <button
              key={scratch}
              type="button"
              onClick={() => onScratch(scratch)}
              className="hover:border-foreground/40 hover:bg-muted/30 focus-visible:ring-ring/50 flex min-h-56 flex-col items-start justify-between rounded-xl border border-dashed p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
            >
              <span className="bg-muted grid size-9 place-items-center rounded-lg [&_svg]:size-4">
                <Plus />
              </span>
              <span className="space-y-1">
                <span className="block text-[15px] font-semibold">
                  Start from scratch
                </span>
                <span className="text-muted-foreground block text-[13px]">
                  An empty {kindLabels[scratch].toLowerCase()} Program.{" "}
                  {kindPitches[scratch]}
                </span>
              </span>
              <span className="text-muted-foreground text-[12px]">
                {kindLabels[scratch]}
              </span>
            </button>
          ))}
      </div>

      <TemplateSheet
        template={open}
        onClose={() => setOpen(null)}
        onUse={(template) => {
          setOpen(null);
          onUse(template);
        }}
      />
    </div>
  );
}

/** "Popular with apps like Airbnb and Uber". */
const examplesText = (examples: string[]) =>
  examples.length === 0
    ? undefined
    : `Popular with apps like ${new Intl.ListFormat(undefined, { type: "conjunction" }).format(examples)}`;

function TemplateCard({
  template,
  onOpen,
}: {
  template: ProgramTemplate;
  onOpen: () => void;
}) {
  const accent = accents[accentOf(template)];
  const examples = examplesText(template.examples);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${template.name}: ${template.pitch}`}
      className="bg-card hover:border-foreground/30 focus-visible:ring-ring/50 group flex min-h-56 flex-col rounded-xl border text-left transition-[border-color,box-shadow] hover:shadow-sm focus-visible:ring-2 focus-visible:outline-none"
    >
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <span
            aria-hidden
            className={cn(
              "grid size-9 place-items-center rounded-lg [&_svg]:size-4",
              accent.tile,
            )}
          >
            {accent.icon}
          </span>
          <span className="flex items-center gap-1.5">
            {template.popular && (
              <Badge
                variant="outline"
                className="gap-1 text-[10px] font-normal"
              >
                <Flame className="text-warning size-3" /> Popular
              </Badge>
            )}
            <Badge variant="outline" className="text-[10px] font-normal">
              {kindLabels[template.kind]}
            </Badge>
          </span>
        </div>
        <div className="space-y-1">
          <div className="font-heading text-[16px] leading-tight font-semibold">
            {template.name}
          </div>
          <p className="text-muted-foreground line-clamp-2 text-[13px] leading-snug">
            {template.pitch}
          </p>
        </div>
        <div className="mt-auto flex flex-wrap gap-1.5">
          {rewardChips(template).map((chip) => (
            <span
              key={chip.key}
              className="bg-muted/60 inline-flex h-6 items-center gap-1 rounded-md px-2 text-[12px]"
            >
              <span className="text-muted-foreground">{chip.who}</span>
              <span className="font-medium">{chip.reward}</span>
            </span>
          ))}
        </div>
      </div>
      <div className="text-muted-foreground flex min-h-11 items-center justify-between gap-3 border-t px-4 py-2.5 text-[12px]">
        <span className="truncate">{template.categories.join(" · ")}</span>
        {template.examples.length > 0 && (
          <span title={examples} className="min-w-0 shrink-0">
            <ExampleApps
              examples={template.examples}
              className="text-foreground font-medium"
            />
          </span>
        )}
      </div>
    </button>
  );
}

/** A template's details: every reward as a sentence, and the Widget copy. */
function TemplateSheet({
  template,
  onClose,
  onUse,
}: {
  template: ProgramTemplate | null;
  onClose: () => void;
  onUse: (template: ProgramTemplate) => void;
}) {
  const accent = template ? accents[accentOf(template)] : undefined;
  return (
    <Sheet open={template !== null} onOpenChange={(next) => !next && onClose()}>
      <SheetContent side="right" className="w-full gap-0 sm:max-w-md">
        {template && accent && (
          <>
            <SheetHeader className="gap-3 border-b">
              <span
                aria-hidden
                className={cn(
                  "grid size-10 place-items-center rounded-lg [&_svg]:size-5",
                  accent.tile,
                )}
              >
                {accent.icon}
              </span>
              <div className="space-y-1">
                <SheetTitle className="font-heading text-[20px]">
                  {template.name}
                </SheetTitle>
                <SheetDescription>{template.pitch}</SheetDescription>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Badge variant="outline" className="text-[11px] font-normal">
                  {kindLabels[template.kind]}
                </Badge>
                {template.categories.map((item) => (
                  <Badge
                    key={item}
                    variant="outline"
                    className="text-[11px] font-normal"
                  >
                    {item}
                  </Badge>
                ))}
              </div>
            </SheetHeader>
            <div className="flex-1 space-y-5 overflow-y-auto p-4 text-[13px]">
              <section className="space-y-2">
                <h3 className="text-[12px] font-medium">What people earn</h3>
                <ul className="space-y-2">
                  {rulesFromTemplate(template, "USD").map((rule) => (
                    <li
                      key={rule.key}
                      className="bg-muted/40 rounded-lg border p-3 leading-relaxed"
                    >
                      <span className="text-muted-foreground block text-[11px]">
                        {rule.identity.name}
                      </span>
                      {draftSentence(template.kind, rule)}
                    </li>
                  ))}
                </ul>
                <p className="text-muted-foreground text-[12px]">
                  You can change every amount before the Program goes live.
                </p>
              </section>
              <section className="space-y-2">
                <h3 className="text-[12px] font-medium">
                  What the Widget says
                </h3>
                <div className="rounded-lg border p-4 text-center">
                  <span className="text-muted-foreground mx-auto mb-2 grid size-8 place-items-center rounded-full border [&_svg]:size-4">
                    <Share2 />
                  </span>
                  <div className="text-[15px] font-semibold">
                    {template.widget.title}
                  </div>
                  <p className="text-muted-foreground mt-1">
                    {template.widget.subtitle}
                  </p>
                  <span className="bg-foreground text-background mt-3 inline-block rounded-md px-3 py-1 text-[12px] font-medium">
                    {template.widget.triggerText}
                  </span>
                </div>
              </section>
              {template.examples.length > 0 && (
                <section className="space-y-2">
                  <h3 className="text-[12px] font-medium">
                    Popular with apps like
                  </h3>
                  <ul className="flex flex-wrap gap-1.5">
                    {template.examples.map((name) => (
                      <li
                        key={name}
                        className="bg-muted/40 inline-flex h-7 items-center gap-1.5 rounded-md border pr-2.5 pl-1.5 text-[12px]"
                      >
                        <BrandLogo name={name} />
                        {name}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
            <SheetFooter className="border-t">
              <Button onClick={() => onUse(template)}>Use this template</Button>
            </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
