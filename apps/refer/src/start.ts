import { buildApp } from "./app.js";
import { parseEnv, type ReferEnv } from "./env.js";

// Starts the server. A startup error prints no secret and exits with code 1.
export const start = async (source: NodeJS.ProcessEnv) => {
  let env: ReferEnv;
  try {
    env = parseEnv(source);
  } catch (err) {
    // The message names each bad variable and shows no value.
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
  try {
    const app = await buildApp({ env });

    await app.listen({ port: env.PORT, host: env.HOST });

    app.log.info(`Refer server listening on ${env.HOST}:${env.PORT}`);

    // A signal drains the server, which also closes the database connection.
    for (const signal of ["SIGINT", "SIGTERM"] as const)
      process.once(signal, () => {
        app.log.info(`Received ${signal}, closing the server`);
        void app.close().then(() => process.exit(0));
      });
  } catch (err) {
    // The stack only: other properties of an error can hold a secret, for
    // example the `input` URL of an invalid DATABASE_URL.
    console.error(err instanceof Error ? (err.stack ?? err.message) : err);
    process.exit(1);
  }
};
