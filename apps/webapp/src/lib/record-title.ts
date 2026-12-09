import { useEffect, useSyncExternalStore } from "react";

/*
 * The title of the record a page shows (a customer or a Program), for the last breadcrumb of the Console header. A record page
 * sets it; the header reads it, and shows "Details" while it is unknown.
 */
let current: string | undefined;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function set(title: string | undefined) {
  if (current === title) return;
  current = title;
  for (const listener of listeners) listener();
}

/** Sets the breadcrumb title of the record page while it is mounted. */
export function useRecordTitle(title: string | undefined) {
  useEffect(() => {
    set(title);
    return () => set(undefined);
  }, [title]);
}

/** The breadcrumb title of the current record page, if any. */
export const useCurrentRecordTitle = () =>
  useSyncExternalStore(subscribe, () => current);
