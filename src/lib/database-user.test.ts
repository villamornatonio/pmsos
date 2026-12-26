import { describe, expect, it, vi } from "vitest";
import { setTransactionUser } from "./database-user";

describe("database transaction identity", () => {
  it("sets both local and Supabase auth contexts", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await setTransactionUser({ query } as never, "user-123");

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("app.current_user_id"),
      ["user-123"],
    );
    expect(query.mock.calls[0][0]).toContain("request.jwt.claim.sub");
    expect(query.mock.calls[0][0]).toContain("request.jwt.claim.role");
  });
});
