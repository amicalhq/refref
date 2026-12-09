import { lazy, Suspense, useEffect, useState } from "react";

// The dialog (cmdk, the search query) loads on the first open, so it is not
// part of the first load of every Project page.
const GlobalSearchDialog = lazy(() => import("./global-search-dialog"));

/**
 * The global search of a Project: ⌘K or Ctrl+K, or any element with
 * `data-search-trigger`, opens it.
 */
export function GlobalSearch({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const show = (next: boolean | ((open: boolean) => boolean)) => {
      setLoaded(true);
      setOpen(next);
    };
    const down = (e: KeyboardEvent) => {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        show((current) => !current);
      }
    };
    const click = (e: MouseEvent) => {
      if (
        e.target instanceof Element &&
        e.target.closest("[data-search-trigger]")
      ) {
        e.preventDefault();
        show(true);
      }
    };
    document.addEventListener("keydown", down);
    document.addEventListener("click", click);
    return () => {
      document.removeEventListener("keydown", down);
      document.removeEventListener("click", click);
    };
  }, []);

  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <GlobalSearchDialog projectId={projectId} open={open} setOpen={setOpen} />
    </Suspense>
  );
}
