import { Link } from "@tanstack/react-router";

/**
 * The not-found view: an unknown path, and a Project route whose ID names
 * no Project of the active Workspace. The active Workspace does not change.
 */
export function NotFound() {
  return (
    <div className="flex min-h-[50vh] flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <h1 className="text-2xl font-semibold">404</h1>
      <p className="text-muted-foreground">This page could not be found.</p>
      <Link to="/" className="text-sm underline">
        Go to the Console
      </Link>
    </div>
  );
}
