import { createLazyFileRoute } from "@tanstack/react-router";
import { AuthCard } from "../components/auth-card";

// The link of the password reset mail opens this page with the token. It is
// open to a signed-in user too.
export const Route = createLazyFileRoute("/reset-password")({
  component: function ResetPassword() {
    return <AuthCard view="RESET_PASSWORD" />;
  },
});
