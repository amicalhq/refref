import { lazy, Suspense, useEffect, useSyncExternalStore } from "react";

/**
 * Sonner, loaded after the first render to keep it out of the entry chunk.
 * The Toaster shows only the toasts created after it mounts, so `toast`
 * waits for it.
 */
const sonner = () => import("sonner");

let markReady = () => {};
const ready = new Promise<void>((resolve) => {
  markReady = resolve;
});

/**
 * The theme of the page: the `dark` class on the root element, which
 * next-themes and the theme script of each `index.html` set. Sonner's own
 * `system` theme would follow the system, not a theme that the user chose.
 */
function subscribeToTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributeFilter: ["class"] });
  return () => observer.disconnect();
}

const pageTheme = () =>
  document.documentElement.classList.contains("dark") ? "dark" : "light";

const LazyToaster = lazy(async () => {
  const { Toaster } = await sonner();
  return {
    default: function ReadyToaster() {
      useEffect(() => markReady(), []);
      const theme = useSyncExternalStore(subscribeToTheme, pageTheme);
      return <Toaster theme={theme} />;
    },
  };
});

/** The toasts of the app. Mount it once, in the root route. */
export function Toaster() {
  return (
    <Suspense>
      <LazyToaster />
    </Suspense>
  );
}

type SonnerToast = Awaited<ReturnType<typeof sonner>>["toast"];

async function show(call: (sonnerToast: SonnerToast) => unknown) {
  const [{ toast: sonnerToast }] = await Promise.all([sonner(), ready]);
  call(sonnerToast);
}

/** Sonner's `toast`, which shows the toast once the Toaster is ready. */
export const toast = Object.assign(
  (...args: Parameters<SonnerToast>) => void show((t) => t(...args)),
  {
    success: (...args: Parameters<SonnerToast["success"]>) =>
      void show((t) => t.success(...args)),
    error: (...args: Parameters<SonnerToast["error"]>) =>
      void show((t) => t.error(...args)),
    info: (...args: Parameters<SonnerToast["info"]>) =>
      void show((t) => t.info(...args)),
    warning: (...args: Parameters<SonnerToast["warning"]>) =>
      void show((t) => t.warning(...args)),
    message: (...args: Parameters<SonnerToast["message"]>) =>
      void show((t) => t.message(...args)),
  },
);
