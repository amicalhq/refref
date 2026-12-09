import { drizzle } from "drizzle-orm/postgres-js";
import { Context, Effect, Layer } from "effect";
import postgres from "postgres";
import type { DBType } from "./index.js";
import * as schema from "./schema.js";

export class Database extends Context.Service<Database, DBType>()(
  "@refref/coredb/Database",
) {}

/**
 * Owns a Postgres client for the layer's scope, without the createDb HMR cache.
 * Connections open on the first query. Shutdown allows pending queries five
 * seconds to finish before Postgres.js destroys the connections.
 */
export function databaseLayer(databaseUrl: string) {
  return Layer.effect(
    Database,
    Effect.gen(function* () {
      const client = yield* Effect.acquireRelease(
        Effect.sync(() => postgres(databaseUrl)),
        (client) => Effect.promise(() => client.end({ timeout: 5 })),
      );

      return drizzle(client, { schema });
    }),
  );
}
