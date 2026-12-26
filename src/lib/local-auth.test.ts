import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  withTransaction: vi.fn(),
  setCookie: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  query: mocks.query,
  withTransaction: mocks.withTransaction,
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    set: mocks.setCookie,
    get: vi.fn(),
    delete: vi.fn(),
  })),
}));

import {
  LocalLoginRateLimitError,
  localLogin,
} from "@/lib/local-auth";

describe("local login hardening", () => {
  beforeEach(() => {
    mocks.query.mockReset();
    mocks.withTransaction.mockReset();
    mocks.setCookie.mockReset();
  });

  it("rejects accounts that have reached the login attempt limit", async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{ account_attempts: 10, client_attempts: 0 }],
      });

    await expect(
      localLogin("person@example.com", "incorrect-password", "203.0.113.1"),
    ).rejects.toBeInstanceOf(LocalLoginRateLimitError);

    expect(mocks.query).toHaveBeenCalledTimes(2);
    expect(mocks.query.mock.calls[0][0]).toContain(
      "create table if not exists public.local_login_attempts",
    );
    expect(mocks.withTransaction).not.toHaveBeenCalled();
  });

  it("records an equally expensive failure for an unknown account", async () => {
    mocks.query
      .mockResolvedValueOnce({
        rows: [{ account_attempts: 0, client_attempts: 0 }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(
      localLogin("missing@example.com", "incorrect-password", "203.0.113.2"),
    ).rejects.toThrow("Email or password is incorrect.");

    expect(mocks.query).toHaveBeenCalledTimes(3);
    expect(mocks.query.mock.calls[2][0]).toContain(
      "insert into local_login_attempts",
    );
    expect(mocks.withTransaction).not.toHaveBeenCalled();
  });
});
