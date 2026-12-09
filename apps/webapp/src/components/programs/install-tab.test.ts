import { expect, it, vi } from "vitest";
import { widgetSnippet } from "./install-tab";

/** Runs the inline script of the Widget snippet with the given globals. */
function runSnippet(globals: {
  window: unknown;
  fetch: unknown;
  console: unknown;
}) {
  const inline = /<script>\n([\s\S]*)<\/script>$/.exec(widgetSnippet);
  expect(inline).not.toBeNull();
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the snippet is the code under test
  const run = new Function("window", "fetch", "console", inline?.[1] ?? "") as (
    window: unknown,
    fetch: unknown,
    console: unknown,
  ) => void;
  run(globals.window, globals.fetch, globals.console);
}

it("catches a failed token fetch, so the host page gets no unhandled rejection", async () => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  const error = vi.fn();
  const init = vi.fn();
  runSnippet({
    window: { RefRef: { init } },
    fetch: () => Promise.resolve({ ok: false }),
    console: { error },
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  process.off("unhandledRejection", unhandled);

  expect(unhandled).not.toHaveBeenCalled();
  expect(init).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledWith(
    "RefRef Widget",
    new Error("Widget authorization failed"),
  );
});

it("awaits and catches a failed init", async () => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  const error = vi.fn();
  const failure = new Error("init failed");
  runSnippet({
    window: { RefRef: { init: () => Promise.reject(failure) } },
    fetch: () =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ token: "t" }),
      }),
    console: { error },
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  process.off("unhandledRejection", unhandled);

  expect(unhandled).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledWith("RefRef Widget", failure);
});

it("names no Project and no Program in init: the token names the Program", async () => {
  const init = vi.fn(() => Promise.resolve());
  runSnippet({
    window: { RefRef: { init } },
    fetch: () =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ token: "t" }),
      }),
    console: { error: vi.fn() },
  });
  await new Promise((resolve) => setTimeout(resolve, 10));

  expect(init).toHaveBeenCalledExactlyOnceWith({
    token: "t",
    getToken: expect.any(Function) as unknown,
    apiUrl: expect.any(String) as unknown,
  });
});
