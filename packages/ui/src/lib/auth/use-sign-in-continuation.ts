"use client";

import { useAuth } from "@better-auth-ui/react";
import { useCallback } from "react";

/**
 * Resolve what happens after a sign-in request succeeds: open `redirectTo`.
 * Every password-based form calls it from `onSuccess`.
 *
 * @returns A callback for the `onSuccess` of a sign-in mutation.
 */
export function useSignInContinuation() {
  const { navigate, redirectTo } = useAuth();

  return useCallback(() => {
    navigate({ to: redirectTo });
  }, [navigate, redirectTo]);
}
