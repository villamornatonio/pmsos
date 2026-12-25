import { afterEach, describe, expect, it } from "vitest";
import {
  isLocalDatabaseConfigured,
  requiresTls,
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

  it("removes URL TLS directives from Supabase transaction pools", () => {
    const result = transactionPoolConnectionString(
      "postgresql://user:password@aws-1.pooler.supabase.com:5432/postgres?sslmode=require",
    );

    expect(result).not.toContain("sslmode");
    expect(result).toContain(":6543/postgres");
  });

  it("encodes raw percent signs in Supabase passwords", () => {
    const result = transactionPoolConnectionString(
      "postgresql://user:%password^value@aws-1.pooler.supabase.com:5432/postgres",
    );

    expect(result).toContain("%25password%5Evalue");
  });

  it("does not double-encode Supabase password characters", () => {
    const result = transactionPoolConnectionString(
      "postgresql://user:%25password%5Evalue@aws-1.pooler.supabase.com:5432/postgres",
    );

    expect(result).toContain("%25password%5Evalue");
    expect(result).not.toContain("%2525");
  });

  it("preserves non-Supabase connection strings", () => {
    const value = "postgresql://user:password@localhost:5432/pms";

    expect(transactionPoolConnectionString(value)).toBe(value);
  });

  it("automatically enables TLS for Supabase database hosts", () => {
    expect(
      requiresTls(
        "postgresql://user:password@aws-1.pooler.supabase.com:6543/postgres",
      ),
    ).toEqual({ rejectUnauthorized: true });
  });

  it("uses standard PostgreSQL semantics for require mode", () => {
    expect(
      requiresTls(
        "postgresql://user:password@database.example.com/pms",
        "require",
      ),
    ).toEqual({ rejectUnauthorized: false });
  });

  it("uses an explicitly configured CA with verification", () => {
    expect(
      requiresTls(
        "postgresql://user:password@database.example.com/pms",
        "verify-full",
        "line one\\nline two",
      ),
    ).toEqual({
      rejectUnauthorized: true,
      ca: "line one\nline two",
    });
  });

  it("does not enable TLS for local PostgreSQL by default", () => {
    expect(
      requiresTls("postgresql://user:password@localhost:5432/pms"),
    ).toBe(false);
  });
});

function setEnvironment(name: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
