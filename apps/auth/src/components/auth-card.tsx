import { useEffect, type ComponentType, type ReactNode } from "react";
import { getRouteApi } from "@tanstack/react-router";
import { ForgotPassword } from "@refref/ui/components/auth/forgot-password";
import { ResetLinkSent } from "@refref/ui/components/auth/reset-link-sent";
import { ResetPassword } from "@refref/ui/components/auth/reset-password";
import { SignIn } from "@refref/ui/components/auth/sign-in";
import { SignUp } from "@refref/ui/components/auth/sign-up";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@refref/ui/components/ui/card";
import { cn } from "@refref/ui/lib/utils";
import { newPasswordPlaceholder } from "@refref/ui/lib/auth-ui";
import { prefilledEmail } from "../lib/prefill-email";

/** The RefRef logo above each card, as on the sign-in page of the Console. */
function Logo() {
  return <img src="/logo.svg" alt="RefRef" className="mx-auto mb-4 h-10" />;
}

type AuthCardView =
  | "SIGN_IN"
  | "SIGN_UP"
  | "FORGOT_PASSWORD"
  | "RESET_LINK_SENT"
  | "RESET_PASSWORD";

/** The Better Auth UI views that the auth app shows. */
const views: Record<
  AuthCardView,
  ComponentType<{
    className?: string;
    cardHeader?: ReactNode;
    defaultEmail?: string;
  }>
> = {
  SIGN_IN: SignIn,
  SIGN_UP: SignUp,
  FORGOT_PASSWORD: ForgotPassword,
  RESET_LINK_SENT: ResetLinkSent,
  RESET_PASSWORD: ResetPassword,
};

/** The heading of each view. */
type Heading = { title: string; description?: string };

const viewHeadings: Record<AuthCardView, Heading> = {
  SIGN_IN: {
    title: "Sign in to RefRef",
    description: "Welcome back. Sign in to manage your referral programs.",
  },
  SIGN_UP: {
    title: "Create your RefRef account",
    description: "Set up referral programs for your product.",
  },
  FORGOT_PASSWORD: {
    title: "Reset your password",
    description: "Enter your email, and we send you a link to reset it.",
  },
  RESET_LINK_SENT: { title: "Check your email" },
  RESET_PASSWORD: {
    title: "Choose a new password",
    description: newPasswordPlaceholder,
  },
};

/**
 * Names the page in the browser tab, such as "Check your email · RefRef". A
 * title that names RefRef already stays as it is.
 */
function usePageTitle(title: string) {
  useEffect(() => {
    const previous = document.title;
    document.title = title.includes("RefRef") ? title : `${title} · RefRef`;
    return () => {
      document.title = previous;
    };
  }, [title]);
}

/** The width and frame of each card of the auth app. */
const cardClassName = "w-full border px-2 py-6 shadow-lg sm:p-8";

/** A Better Auth UI view with the RefRef header. */
export function AuthCard({
  view,
  defaultEmail,
}: {
  view: AuthCardView;
  /** The first value of the email field of sign-in and sign-up. */
  defaultEmail?: string;
}) {
  const heading = viewHeadings[view];
  usePageTitle(heading.title);
  const View = views[view];
  return (
    <View
      className={cn(cardClassName, "max-w-md")}
      defaultEmail={defaultEmail}
      cardHeader={
        <div className="mb-2 text-center">
          <Logo />
          <h1 className="text-2xl font-semibold tracking-tight">
            {heading.title}
          </h1>
          {heading.description && (
            <p className="text-muted-foreground mt-2 text-sm">
              {heading.description}
            </p>
          )}
        </div>
      }
    />
  );
}

const signedOut = getRouteApi("/_signed-out");

/**
 * A sign-in page. The provider of the root layout returns the sign-in to the
 * callback page with the `redirectTo` of the page. Sign-in and sign-up fill
 * in the `email` of the page.
 */
export function SignedOutCard({ view }: { view: AuthCardView }) {
  const { email } = signedOut.useSearch();
  return <AuthCard view={view} defaultEmail={prefilledEmail(email)} />;
}

/** The message for an error that core sends back after a sign-in. */
export const signInFailedMessage =
  "The sign-in did not complete, or the sign-in link is not valid or has expired. Try again.";

/** A card for the pages of the auth app that Better Auth UI does not have. */
export function PageCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  usePageTitle(title);
  return (
    <Card className={cn(cardClassName, "max-w-md")}>
      <CardHeader className="text-center">
        <Logo />
        <CardTitle className="text-xl">{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      {children && <CardContent className="grid gap-4">{children}</CardContent>}
    </Card>
  );
}
