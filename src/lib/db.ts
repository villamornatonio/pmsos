import { Pool, type PoolClient, type QueryResultRow } from "pg";

declare global {
  var pmsPool: Pool | undefined;
}

export function isLocalDatabaseConfigured(): boolean {
  return (
    process.env.LOCAL_DATABASE === "true" &&
    Boolean(process.env.DATABASE_URL)
  );
}

export function getPool(): Pool {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured.");
  }

  if (!global.pmsPool) {
    global.pmsPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 10,
    });
    global.pmsPool.on("error", (error) => {
      console.error("Unexpected Postgres pool error:", error.message);
    });
  }

  return global.pmsPool;
}

export async function query<T extends QueryResultRow>(
  text: string,
  values: unknown[] = [],
) {
  return getPool().query<T>(text, values);
}

export async function withTransaction<T>(
  operation: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();

  try {
    await client.query("begin");
    const result = await operation(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
