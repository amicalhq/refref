/**
 * The bridge from the app page to the app: JSON strings through the first
 * channel that exists. React Native WebView, an iOS
 * `WKScriptMessageHandler` named `refref`, or an object named `RefRefNative`
 * (Android `WebViewCompat.addWebMessageListener`, a Flutter
 * `JavaScriptChannel`). The bridge is optional.
 */

/** A message of the page to the app. */
export type BridgeMessage =
  | { type: "refref:share"; text: string; url?: string }
  | { type: "refref:token" };

/** Sends a message to the app. */
export type Bridge = (message: BridgeMessage) => void;

interface Channel {
  postMessage: (message: string) => void;
}

// The app adds these objects; the page does not trust their shape.
declare global {
  interface Window {
    ReactNativeWebView?: unknown;
    webkit?: { messageHandlers?: Record<string, unknown> };
    RefRefNative?: unknown;
  }
}

const isChannel = (value: unknown): value is Channel =>
  typeof value === "object" &&
  value !== null &&
  "postMessage" in value &&
  typeof value.postMessage === "function";

/** The bridge through the first channel that exists, or undefined. */
export function findBridge(win: Window = window): Bridge | undefined {
  const channel = [
    win.ReactNativeWebView,
    win.webkit?.messageHandlers?.refref,
    win.RefRefNative,
  ].find(isChannel);
  if (!channel) return undefined;
  return (message) => channel.postMessage(JSON.stringify(message));
}
