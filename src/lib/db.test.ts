import { afterEach, describe, expect, it } from "vitest";
import { isLocalDatabaseConfigured } from "@/lib/db";

const originalLocalDatabase = process.env.LOCAL_DATABASE;
const originalDatabaseUrl = process.env.DATABASE_URL;

afterEach(() => {
  setEnvironment("LOCAL_DATABASE", originalLocalDatabase);
  setEnvironment("DATABASE_URL", originalDatabaseUrl);
});

describe("isLocalDatabaseConfigured", () => {
  it("requires an explicit local database opt-in", () => {
    delete process.env.LOCAL_DATABASE;
    process.env.DATABASE_URL = "postgresql://example.invalid/pms";

    expect(isLocalDatabaseConfigured()).toBe(false);
  });

  it("enables local mode only with its flag and connection URL", () => {
    process.env.LOCAL_DATABASE = "true";
    process.env.DATABASE_URL = "postgresql://example.invalid/pms";

    expect(isLocalDatabaseConfigured()).toBe(true);
  });

  it("does not enable local mode when the connection URL is absent", () => {
    process.env.LOCAL_DATABASE = "true";
    delete process.env.DATABASE_URL;

    expect(isLocalDatabaseConfigured()).toBe(false);
  });
});

function setEnvironment(name: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
