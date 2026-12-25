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
        configuredDatabaseCa(),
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
): false | { rejectUnauthorized: boolean; ca?: string } {
  const normalizedMode = configuredMode?.trim().toLowerCase();
  try {
    const url = new URL(connectionString);
    const urlMode = url.searchParams.get("sslmode")?.toLowerCase();
    const effectiveMode = normalizedMode ?? urlMode;
    const tls = {
      rejectUnauthorized:
        Boolean(configuredCa) ||
        !effectiveMode ||
        effectiveMode === "verify-ca" ||
        effectiveMode === "verify-full",
      ...(configuredCa ? { ca: configuredCa.replace(/\\n/g, "\n") } : {}),
    };
    if (
      url.hostname.endsWith(".supabase.com") ||
      normalizedMode === "require" ||
      normalizedMode === "verify-ca" ||
      normalizedMode === "verify-full" ||
      urlMode === "require" ||
      urlMode === "verify-ca" ||
      urlMode === "verify-full"
    ) {
      return tls;
    }
  } catch {
    const tls = {
      rejectUnauthorized:
        Boolean(configuredCa) ||
        normalizedMode !== "require",
      ...(configuredCa ? { ca: configuredCa.replace(/\\n/g, "\n") } : {}),
    };
    return normalizedMode === "require" ||
      normalizedMode === "verify-ca" ||
      normalizedMode === "verify-full"
      ? tls
      : false;
  }
  return false;
}

function configuredDatabaseCa(): string | undefined {
  if (process.env.DB_SSL_CA) return process.env.DB_SSL_CA;
  if (!process.env.DB_SSL_CA_BASE64) return undefined;
  try {
    return Buffer.from(process.env.DB_SSL_CA_BASE64, "base64").toString(
      "utf8",
    );
  } catch {
    throw new Error(
      "DB_SSL_CA_BASE64 is invalid. Provide a base64-encoded PEM certificate.",
    );
  }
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
