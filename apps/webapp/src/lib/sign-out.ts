import { useQueryClient } from "@tanstack/react-query";
import { config } from "./config";

/**
 * Signs out: clears the query cache, then opens the sign-out page of the
 * auth app, which signs out of core and opens sign-in.
 */
export function useSignOut() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.clear();
    window.location.assign(`${config.authAppURL}/sign-out`);
  };
}
