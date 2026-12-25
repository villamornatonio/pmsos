import { Pool, type PoolClient, type QueryResultRow } from "pg";

declare global {
  var pmsPool: Pool | undefined;
}

export function isLocalDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL ?? process.env.DB_URL);
}

export function getPool(): Pool {
  const connectionString = transactionPoolConnectionString(
    process.env.DATABASE_URL ?? process.env.DB_URL,
  );
  if (!connectionString) {
    throw new Error("DATABASE_URL or DB_URL is not configured.");
  }

  if (!global.pmsPool) {
    global.pmsPool = new Pool({
      connectionString,
      ssl: requiresTls(
        connectionString,
        process.env.DB_SSLMODE,
        process.env.DB_SSL_CA,
      ),
      max: Math.max(
        1,
        Math.min(3, Number(process.env.DATABASE_POOL_SIZE) || 3),
      ),
      min: 0,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 8_000,
      allowExitOnIdle: true,
    });
    global.pmsPool.on("error", (error) => {
      console.error("Unexpected Postgres pool error:", error.message);
    });
  }

  return global.pmsPool;
}

export function transactionPoolConnectionString(
  value: string | undefined,
): string | undefined {
  if (!value) return value;
  try {
    const url = new URL(value);
    if (
      url.hostname.startsWith("aws-") &&
      url.hostname.endsWith(".pooler.supabase.com")
    ) {
      url.password = url.password.replace(
        /%(?![0-9A-Fa-f]{2})/g,
        "%25",
      );
      url.port = "6543";
      url.searchParams.set("pgbouncer", "true");
      url.searchParams.delete("sslmode");
      url.searchParams.delete("sslcert");
      url.searchParams.delete("sslkey");
      url.searchParams.delete("sslrootcert");
    }
    return url.toString();
  } catch {
    return value;
  }
}

export function requiresTls(
  connectionString: string,
  configuredMode?: string,
  configuredCa?: string,
): false | { rejectUnauthorized: true; ca?: string } {
  const tls = {
    rejectUnauthorized: true as const,
    ...(configuredCa ? { ca: configuredCa.replace(/\\n/g, "\n") } : {}),
  };
  try {
    const url = new URL(connectionString);
    if (
      url.hostname.endsWith(".supabase.com") ||
      configuredMode === "require" ||
      url.searchParams.get("sslmode") === "require"
    ) {
      return tls;
    }
  } catch {
    return configuredMode === "require" ? tls : false;
  }
  return false;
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
