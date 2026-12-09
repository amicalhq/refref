import { createLazyFileRoute } from "@tanstack/react-router";
import { SignedOutCard } from "../../components/auth-card";

export const Route = createLazyFileRoute("/_signed-out/sign-up")({
  component: function SignUp() {
    return <SignedOutCard view="SIGN_UP" />;
  },
});
