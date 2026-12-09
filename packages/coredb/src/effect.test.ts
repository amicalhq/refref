import { Deferred, Effect, Exit, Fiber } from "effect";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Database, databaseLayer } from "./effect.js";

const mocks = vi.hoisted(() => {
  const end = vi.fn<() => Promise<void>>();
  const client = { end };
  const database = { name: "test database" };
  return {
    end,
    client,
    database,
    postgres: vi.fn(() => client),
    drizzle: vi.fn(() => database),
  };
});

vi.mock("postgres", () => ({ default: mocks.postgres }));
vi.mock("drizzle-orm/postgres-js", () => ({ drizzle: mocks.drizzle }));

const databaseUrl = "postgres://localhost/effect_lifecycle_test";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.end.mockResolvedValue(undefined);
});

describe("databaseLayer", () => {
  it("acquires lazily and awaits client shutdown after success", async () => {
    const layer = databaseLayer(databaseUrl);
    expect(mocks.postgres).not.toHaveBeenCalled();

    const closing = Deferred.makeUnsafe<void>();
    const closed = Deferred.makeUnsafe<void>();
    mocks.end.mockImplementationOnce(() => {
      Effect.runSync(Deferred.succeed(closing, undefined));
      return Effect.runPromise(Deferred.await(closed));
    });

    let completed = false;
    const result = Effect.runPromise(Effect.provide(Database, layer)).then(
      (value) => {
        completed = true;
        return value;
      },
    );
    await Effect.runPromise(Deferred.await(closing));
    expect(completed).toBe(false);
    Effect.runSync(Deferred.succeed(closed, undefined));

    expect(await result).toBe(mocks.database);
    expect(mocks.postgres).toHaveBeenCalledWith(databaseUrl);
    expect(mocks.end).toHaveBeenCalledExactlyOnceWith({ timeout: 5 });
  });

  it("releases the client when the consumer fails", async () => {
    const program = Effect.gen(function* () {
      yield* Database;
      return yield* Effect.fail("query failed");
    });

    const exit = await Effect.runPromiseExit(
      Effect.provide(program, databaseLayer(databaseUrl)),
    );

    expect(exit).toEqual(Exit.fail("query failed"));
    expect(mocks.end).toHaveBeenCalledOnce();
  });

  it("releases the client when the consumer is interrupted", async () => {
    const ready = Deferred.makeUnsafe<void>();
    const program = Effect.gen(function* () {
      yield* Database;
      yield* Deferred.succeed(ready, undefined);
      return yield* Effect.never;
    });
    const fiber = Effect.runFork(
      Effect.provide(program, databaseLayer(databaseUrl)),
    );

    await Effect.runPromise(Deferred.await(ready));
    await Effect.runPromise(Fiber.interrupt(fiber));

    expect(mocks.end).toHaveBeenCalledOnce();
  });

  it("releases the client if Drizzle initialization throws", async () => {
    const error = new Error("Drizzle initialization failed");
    mocks.drizzle.mockImplementationOnce(() => {
      throw error;
    });

    const exit = await Effect.runPromiseExit(
      Effect.provide(Database, databaseLayer(databaseUrl)),
    );

    expect(exit).toEqual(Exit.die(error));
    expect(mocks.end).toHaveBeenCalledOnce();
  });

  it("creates a new client for each independently provided scope", async () => {
    const layer = databaseLayer(databaseUrl);

    await Effect.runPromise(Effect.provide(Database, layer));
    await Effect.runPromise(Effect.provide(Database, layer));

    expect(mocks.postgres).toHaveBeenCalledTimes(2);
    expect(mocks.end).toHaveBeenCalledTimes(2);
  });
});
