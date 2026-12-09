import { createLazyFileRoute } from "@tanstack/react-router";
import { SignedOutCard } from "../../components/auth-card";

// The forgot-password page opens this page after it sends the reset link.
export const Route = createLazyFileRoute("/_signed-out/reset-link-sent")({
  component: function ResetLinkSent() {
    return <SignedOutCard view="RESET_LINK_SENT" />;
  },
});
