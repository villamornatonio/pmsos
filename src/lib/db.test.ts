import { afterEach, describe, expect, it } from "vitest";
import {
  isLocalDatabaseConfigured,
  transactionPoolConnectionString,
} from "@/lib/db";

const originalLocalDatabase = process.env.LOCAL_DATABASE;
const originalDatabaseUrl = process.env.DATABASE_URL;
const originalDbUrl = process.env.DB_URL;

afterEach(() => {
  setEnvironment("LOCAL_DATABASE", originalLocalDatabase);
  setEnvironment("DATABASE_URL", originalDatabaseUrl);
  setEnvironment("DB_URL", originalDbUrl);
});

describe("isLocalDatabaseConfigured", () => {
  it("enables local mode from DATABASE_URL alone", () => {
    process.env.DATABASE_URL = "postgresql://example.invalid/pms";
    delete process.env.DB_URL;

    expect(isLocalDatabaseConfigured()).toBe(true);
  });

  it("supports DB_URL as an alternate connection variable", () => {
    delete process.env.DATABASE_URL;
    process.env.DB_URL = "postgresql://example.invalid/pms";

    expect(isLocalDatabaseConfigured()).toBe(true);
  });

  it("does not enable local mode when the connection URL is absent", () => {
    delete process.env.DATABASE_URL;
    delete process.env.DB_URL;

    expect(isLocalDatabaseConfigured()).toBe(false);
  });

  it("uses Supabase transaction pooling for serverless connections", () => {
    const result = transactionPoolConnectionString(
      "postgresql://user:password@aws-0-example.pooler.supabase.com:5432/postgres?sslmode=require",
    );

    expect(result).toContain(":6543/postgres");
    expect(result).toContain("pgbouncer=true");
  });

  it("preserves non-Supabase connection strings", () => {
    const value = "postgresql://user:password@localhost:5432/pms";

    expect(transactionPoolConnectionString(value)).toBe(value);
  });
});

function setEnvironment(name: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
