import { useEffect, useState } from "react";

/**
 * The seconds left of a cooldown, and `start` to begin one of `seconds`.
 * `initial` starts the first cooldown at once, for an action that the page
 * has just done.
 */
export function useCooldown(seconds: number, initial = false) {
  const [left, setLeft] = useState(initial ? seconds : 0);

  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);

  return { left, start: () => setLeft(seconds) };
}

/** Seconds between two verification mails; core allows one a minute. */
export const verificationMailCooldown = 60;
