import { useState, type ReactNode } from "react";
import type { z } from "zod";
import { toast } from "@refref/ui/components/toast";
import { androidPackageNameSchema, appStoreIdSchema } from "@refref/types";
import { Button } from "@refref/ui/components/ui/button";
import { Card, CardContent, CardFooter } from "@refref/ui/components/ui/card";
import { Input } from "@refref/ui/components/ui/input";
import { Skeleton } from "@refref/ui/components/ui/skeleton";
import { Switch } from "@refref/ui/components/ui/switch";
import { useIsWorkspaceAdmin } from "@refref/ui/hooks/use-workspace-admin";
import { useConsoleMutation, useConsoleQuery } from "../../lib/console";
import { Field } from "../form-field";

interface MobileApp {
  playPackageName: string;
  appStoreId: string;
  androidRedirect: boolean;
  iosInterstitial: boolean;
}

/** The message of the schema for a value it refuses; an empty field is none. */
function errorOf(schema: z.ZodType<string>, value: string) {
  if (value === "") return undefined;
  const parsed = schema.safeParse(value);
  return parsed.success ? undefined : parsed.error.issues[0]?.message;
}

/** A switch with its label and help, which point at it by ID. */
function SwitchRow({
  id,
  label,
  help,
  checked,
  disabled,
  onCheckedChange,
}: {
  id: string;
  label: string;
  help: string;
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-0.5">
        <div id={`${id}-label`} className="text-sm font-medium">
          {label}
        </div>
        <p id={`${id}-help`} className="text-muted-foreground text-xs">
          {help}
        </p>
      </div>
      <Switch
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-help`}
        onCheckedChange={onCheckedChange}
      />
    </div>
  );
}

function Shell({
  children,
  footer,
}: {
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <Card className="w-full pb-0 text-start">
      <div className="space-y-2 px-6 pt-6">
        <div className="text-base font-medium">Mobile app</div>
        <div className="text-muted-foreground text-sm">
          When a referred friend opens your landing page on a phone, the RefRef
          landing script can send Android phones to Google Play and show iPhone
          users a page that opens the App Store. Both carry the referral into
          your app. Your app reads it at first launch, and your backend
          identifies it at signup.
        </div>
      </div>
      <CardContent className="space-y-5">{children}</CardContent>
      <CardFooter className="bg-sidebar flex flex-col justify-between gap-4 rounded-b-xl border-t !py-5 md:flex-row">
        <div className="text-muted-foreground text-center text-xs md:text-start md:text-sm">
          Live and Sandbox each keep their own settings, so a Sandbox can name a
          test build.
        </div>
        {footer}
      </CardFooter>
    </Card>
  );
}

/**
 * The Project's app and the landing script's store redirects. Every member reads them; an owner or admin changes them. A switch
 * needs the identifier of its store, and an empty identifier turns its
 * switch off.
 */
export function MobileAppCard({ projectId }: { projectId: string }) {
  const isAdmin = useIsWorkspaceAdmin();
  const { data: project } = useConsoleQuery("project.get", {}, projectId);
  const stored: MobileApp | undefined = project && {
    playPackageName: project.playPackageName ?? "",
    appStoreId: project.appStoreId ?? "",
    androidRedirect: project.androidRedirect,
    iosInterstitial: project.iosInterstitial,
  };
  const [draft, setDraft] = useState<MobileApp>();
  const [loaded, setLoaded] = useState<MobileApp>();
  // Load the stored settings when they change; this adjusts state during
  // render.
  if (stored && JSON.stringify(stored) !== JSON.stringify(loaded)) {
    setLoaded(stored);
    setDraft(stored);
  }
  const save = useConsoleMutation("project.updateMobileApp", {
    projectId,
    invalidates: ["project.get", "project.getAll"],
    onSuccess: () => toast.success("Mobile app saved"),
    onError: (error) => toast.error(error.message),
  });

  if (!draft)
    return (
      <Shell>
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-16 w-full" />
      </Shell>
    );

  const editable = isAdmin === true && !save.isPending;
  const packageError = errorOf(androidPackageNameSchema, draft.playPackageName);
  const storeIdError = errorOf(appStoreIdSchema, draft.appStoreId);
  const hasPackage = draft.playPackageName !== "" && !packageError;
  const hasStoreId = draft.appStoreId !== "" && !storeIdError;
  const dirty = JSON.stringify(draft) !== JSON.stringify(loaded);
  const orNull = (value: string) => (value === "" ? null : value);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({
          playPackageName: orNull(draft.playPackageName),
          appStoreId: orNull(draft.appStoreId),
          androidRedirect: draft.androidRedirect,
          iosInterstitial: draft.iosInterstitial,
        });
      }}
    >
      <Shell
        footer={
          isAdmin === true && (
            <Button
              type="submit"
              disabled={
                !editable ||
                !dirty ||
                packageError !== undefined ||
                storeIdError !== undefined
              }
            >
              {save.isPending ? "Saving…" : "Save mobile app"}
            </Button>
          )
        }
      >
        <Field
          id="playPackageName"
          label="Google Play package"
          hint="The application ID of your Android app."
          error={packageError}
        >
          <Input
            id="playPackageName"
            className="font-mono sm:max-w-80"
            spellCheck={false}
            placeholder="com.acme.app"
            value={draft.playPackageName}
            disabled={!editable}
            aria-invalid={packageError !== undefined}
            aria-describedby="playPackageName-help"
            onChange={(event) => {
              const playPackageName = event.target.value.trim();
              setDraft({
                ...draft,
                playPackageName,
                androidRedirect:
                  playPackageName !== "" && draft.androidRedirect,
              });
            }}
          />
        </Field>
        <Field
          id="appStoreId"
          label="App Store ID"
          hint="The digits after id in your App Store link."
          error={storeIdError}
        >
          <Input
            id="appStoreId"
            className="font-mono sm:max-w-80"
            inputMode="numeric"
            spellCheck={false}
            placeholder="1234567890"
            value={draft.appStoreId}
            disabled={!editable}
            aria-invalid={storeIdError !== undefined}
            aria-describedby="appStoreId-help"
            onChange={(event) => {
              const appStoreId = event.target.value.trim();
              setDraft({
                ...draft,
                appStoreId,
                iosInterstitial: appStoreId !== "" && draft.iosInterstitial,
              });
            }}
          />
        </Field>
        <SwitchRow
          id="androidRedirect"
          label="Send Android phones to Google Play"
          help={
            hasPackage
              ? "The landing script opens your app in Google Play and gives the referral to the install."
              : "Add the Google Play package first."
          }
          checked={draft.androidRedirect}
          disabled={!editable || !hasPackage}
          onCheckedChange={(androidRedirect) =>
            setDraft({ ...draft, androidRedirect })
          }
        />
        <SwitchRow
          id="iosInterstitial"
          label="Show an App Store page on iPhones"
          help={
            hasStoreId
              ? "The landing script shows a page with your brand and a button. The button copies the referral link and opens your app in the App Store."
              : "Add the App Store ID first."
          }
          checked={draft.iosInterstitial}
          disabled={!editable || !hasStoreId}
          onCheckedChange={(iosInterstitial) =>
            setDraft({ ...draft, iosInterstitial })
          }
        />
        {isAdmin === false && (
          <p className="text-muted-foreground text-[13px]">
            Only a Workspace owner or admin can change the mobile app settings.
          </p>
        )}
      </Shell>
    </form>
  );
}
