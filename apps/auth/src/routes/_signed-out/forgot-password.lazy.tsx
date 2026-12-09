import { createLazyFileRoute } from "@tanstack/react-router";
import { SignedOutCard } from "../../components/auth-card";

export const Route = createLazyFileRoute("/_signed-out/forgot-password")({
  component: function ForgotPassword() {
    return <SignedOutCard view="FORGOT_PASSWORD" />;
  },
});
