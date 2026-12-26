import type { PoolClient } from "pg";

export async function setTransactionUser(
  client: PoolClient,
  userId: string,
): Promise<void> {
  await client.query(
    `select
      set_config('app.current_user_id', $1, true),
      set_config('request.jwt.claim.sub', $1, true),
      set_config('request.jwt.claim.role', 'authenticated', true)`,
    [userId],
  );
}
