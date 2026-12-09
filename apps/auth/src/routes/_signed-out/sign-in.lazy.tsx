import { createLazyFileRoute } from "@tanstack/react-router";
import { SignedOutCard } from "../../components/auth-card";

export const Route = createLazyFileRoute("/_signed-out/sign-in")({
  component: function SignIn() {
    return <SignedOutCard view="SIGN_IN" />;
  },
});
