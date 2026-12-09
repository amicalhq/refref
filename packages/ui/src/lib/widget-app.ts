/**
 * The Widget in the app page of a WebView. A link that leaves the Widget
 * navigates the page itself, and the app opens each URL outside the page's
 * origin outside the WebView. The share-sheet button
 * shows at every width when `navigator.share` or `share` exists. Without
 * this option (the web Widget and the Console preview), links open a new
 * window.
 */
export interface WidgetInApp {
  /**
   * Opens the share sheet of the app through its bridge. The Widget calls
   * it only when `navigator.share` is missing.
   */
  share?: (data: { text: string; url?: string }) => void;
}

/**
 * What the app page asks after a session ended. A reload has no token, so
 * it does not ask to reload the page.
 */
export const reopenHint = "Close this screen and open it again";

/** The `target` of a link that leaves the Widget. */
export const linkTarget = (app: WidgetInApp | undefined) =>
  app ? undefined : "_blank";
