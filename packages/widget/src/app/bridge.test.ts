import { describe, expect, it, vi } from "vitest";
import { findBridge } from "./bridge";

/** A window with the given app channels. */
const windowWith = (channels: Record<string, unknown>) =>
  channels as unknown as Window;

describe("the bridge of the app page", () => {
  it("uses the first channel that exists: React Native, iOS, then RefRefNative", () => {
    const reactNative = { postMessage: vi.fn() };
    const ios = { postMessage: vi.fn() };
    const native = { postMessage: vi.fn() };

    findBridge(
      windowWith({
        ReactNativeWebView: reactNative,
        webkit: { messageHandlers: { refref: ios } },
        RefRefNative: native,
      }),
    )?.({ type: "refref:token" });
    expect(reactNative.postMessage).toHaveBeenCalledOnce();

    findBridge(
      windowWith({
        webkit: { messageHandlers: { refref: ios } },
        RefRefNative: native,
      }),
    )?.({ type: "refref:token" });
    expect(ios.postMessage).toHaveBeenCalledOnce();

    findBridge(windowWith({ RefRefNative: native }))?.({
      type: "refref:token",
    });
    expect(native.postMessage).toHaveBeenCalledOnce();
  });

  it("keeps the iOS handler as the receiver of postMessage", () => {
    const ios = {
      received: [] as string[],
      postMessage(message: string) {
        this.received.push(message);
      },
    };
    findBridge(windowWith({ webkit: { messageHandlers: { refref: ios } } }))?.({
      type: "refref:token",
    });
    expect(ios.received).toEqual(['{"type":"refref:token"}']);
  });

  it("finds no bridge without a channel, or with an object that cannot post", () => {
    expect(findBridge(windowWith({}))).toBeUndefined();
    expect(
      findBridge(
        windowWith({
          ReactNativeWebView: { postMessage: "no" },
          webkit: { messageHandlers: { other: { postMessage: vi.fn() } } },
          RefRefNative: null,
        }),
      ),
    ).toBeUndefined();
  });

  it("sends each message as a JSON string", () => {
    const native = { postMessage: vi.fn() };
    const bridge = findBridge(windowWith({ RefRefNative: native }));
    bridge?.({
      type: "refref:share",
      text: "Join me on Acme",
      url: "https://refer.test/k7m2",
    });
    bridge?.({ type: "refref:share", text: "Use my code K7M2." });
    bridge?.({ type: "refref:token" });
    expect(native.postMessage.mock.calls).toEqual([
      [
        '{"type":"refref:share","text":"Join me on Acme","url":"https://refer.test/k7m2"}',
      ],
      ['{"type":"refref:share","text":"Use my code K7M2."}'],
      ['{"type":"refref:token"}'],
    ]);
  });
});
