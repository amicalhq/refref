import { describe, expect, it } from "vitest";
import { parseEnv } from "../src/env.js";

const databaseUrl = "postgresql://refref:db-password@localhost:5432/refref";

function parseError(source: NodeJS.ProcessEnv) {
  try {
    parseEnv(source);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("parseEnv accepted an invalid environment");
}

describe("redirect service environment", () => {
  it("applies the defaults to a valid environment", () => {
    expect(parseEnv({ DATABASE_URL: databaseUrl, HOST: "" })).toEqual({
      NODE_ENV: "development",
      PORT: 3002,
      HOST: "0.0.0.0",
      LOG_LEVEL: "info",
      DATABASE_URL: databaseUrl,
    });
    expect(
      parseEnv({
        NODE_ENV: "production",
        DATABASE_URL: databaseUrl,
        PORT: "8080",
        LOG_LEVEL: "warn",
      }),
    ).toMatchObject({ NODE_ENV: "production", PORT: 8080, LOG_LEVEL: "warn" });
  });

  it("names each missing variable", () => {
    expect(parseError({ NODE_ENV: "production" })).toBe(
      "Invalid redirect service environment:\n- DATABASE_URL is missing",
    );
  });

  it("names each invalid variable and shows no value", () => {
    const message = parseError({
      NODE_ENV: "staging",
      DATABASE_URL: "mysql://refref:db-password@localhost/refref",
      PORT: "70000",
    });
    expect(message.split("\n")).toEqual([
      "Invalid redirect service environment:",
      expect.stringMatching(/^- NODE_ENV is invalid: Invalid option/),
      "- PORT is invalid: Too big: expected number to be <=65535",
      "- DATABASE_URL is invalid: Expected a postgres:// or postgresql:// URL",
    ]);
    expect(message).not.toContain("db-password");
  });
});
