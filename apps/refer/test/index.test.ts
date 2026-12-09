import { format } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { start } from "../src/start.js";

describe("redirect service startup", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // In the test process, not a child process: a child loads the whole server
  // module graph again, which takes longer than any fixed deadline when the
  // machine is busy.
  it("prints no secret of a startup error", async () => {
    const output: string[] = [];
    for (const method of ["debug", "info", "log", "warn", "error"] as const)
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        output.push(format(...args));
      });
    for (const stream of [process.stdout, process.stderr])
      vi.spyOn(stream, "write").mockImplementation(
        (chunk: string | Uint8Array) => {
          output.push(Buffer.from(chunk).toString());
          return true;
        },
      );
    const exit = vi
      .spyOn(process, "exit")
      .mockImplementation(() => undefined as never);

    // The scheme check passes, but postgres.js cannot parse the port. Its
    // URL error holds the full URL in the `input` property.
    await start({
      DATABASE_URL: "postgres://refref:s3cret-pw@db.example:99999/refref",
    });

    expect(exit.mock.calls).toEqual([[1]]);
    expect(output.join("\n")).toContain("Invalid URL");
    expect(output.join("\n")).not.toContain("s3cret-pw");
  });
});
