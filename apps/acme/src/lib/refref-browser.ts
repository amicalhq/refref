/**
 * Waits until the RefRef landing script has exchanged a referral handoff of
 * the URL, so that the signup request carries the `refref_handle` cookie.
 * Capture never blocks the form: the wait ends after `timeoutMs`, and a
 * script that has not loaded is not awaited.
 */
export function captureSettled(timeoutMs = 3000): Promise<void> {
  const attribution = (
    window as Window & { RefRefAttribution?: { capture(): Promise<void> } }
  ).RefRefAttribution;
  if (!attribution) return Promise.resolve();
  return Promise.race([
    attribution.capture(),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}
