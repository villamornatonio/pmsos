import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";
import { cookies } from "next/headers";
import { query, withTransaction } from "@/lib/db";
import type { CurrentUser, UserRole } from "@/lib/access";

const scryptAsync = promisify(scrypt);
const sessionCookie = "pms_local_session";
const sessionLifetimeSeconds = 60 * 60 * 12;
const loginWindow = "15 minutes";
const maxLoginAttemptsPerAccount = 10;
const maxLoginAttemptsPerClient = 30;
let dummyPasswordHash: Promise<string> | undefined;
let loginAttemptsSchema: Promise<void> | undefined;

export class LocalLoginRateLimitError extends Error {
  readonly status = 429;
}

export async function createLocalPasswordHash(password: string): Promise<string> {
  if (password.length < 10) {
    throw new Error("Password must be at least 10 characters.");
  }
  const salt = randomBytes(16);
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `scrypt$${salt.toString("base64")}$${derived.toString("base64")}`;
}

export async function verifyLocalPassword(
  password: string,
  encoded: string,
): Promise<boolean> {
  const [algorithm, saltValue, hashValue] = encoded.split("$");
  if (algorithm !== "scrypt" || !saltValue || !hashValue) return false;
  const salt = Buffer.from(saltValue, "base64");
  const expected = Buffer.from(hashValue, "base64");
  const actual = (await scryptAsync(password, salt, expected.length)) as Buffer;
  return (
    actual.length === expected.length && timingSafeEqual(actual, expected)
  );
}

export async function localLogin(
  email: string,
  password: string,
  clientIdentity = "unknown",
) {
  const normalizedEmail = email.trim().toLowerCase();
  const accountFingerprint = fingerprint(normalizedEmail);
  const clientFingerprint = fingerprint(clientIdentity);
  await ensureLoginAttemptsSchema();
  const attempts = await query<{
    account_attempts: number;
    client_attempts: number;
  }>(
    `select
      count(*) filter (where account_fingerprint = $1)::int account_attempts,
      count(*) filter (where client_fingerprint = $2)::int client_attempts
     from local_login_attempts
     where attempted_at > now() - interval '${loginWindow}'
       and (account_fingerprint = $1 or client_fingerprint = $2)`,
    [accountFingerprint, clientFingerprint],
  );
  const attemptCount = attempts.rows[0];
  if (
    attemptCount &&
    (attemptCount.account_attempts >= maxLoginAttemptsPerAccount ||
      attemptCount.client_attempts >= maxLoginAttemptsPerClient)
  ) {
    throw new LocalLoginRateLimitError(
      "Too many sign-in attempts. Please try again later.",
    );
  }

  const account = await query<{
    id: string;
    full_name: string;
    email: string;
    password_hash: string;
    roles: UserRole[] | null;
  }>(
    `select p.id, p.full_name, p.email, la.password_hash,
      array_agg(r.code) filter (where r.code is not null) roles
     from profiles p
     join local_accounts la on la.profile_id = p.id
     left join user_roles ur on ur.user_id = p.id
     left join roles r on r.id = ur.role_id
     where lower(p.email) = $1 and p.active
     group by p.id, la.password_hash`,
    [normalizedEmail],
  );
  const row = account.rows[0];
  const passwordHash =
    row?.password_hash ??
    (await (dummyPasswordHash ??= createLocalPasswordHash(
      "deliberately-invalid-login",
    )));
  const validPassword = await verifyLocalPassword(password, passwordHash);
  if (!row || !validPassword) {
    await query(
      `insert into local_login_attempts(
        account_fingerprint,
        client_fingerprint
      ) values ($1, $2)`,
      [accountFingerprint, clientFingerprint],
    );
    throw new Error("Email or password is incorrect.");
  }

  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashSessionToken(token);
  await withTransaction(async (client) => {
    await client.query(
      "update local_sessions set revoked_at = now() where profile_id = $1 and revoked_at is null",
      [row.id],
    );
    await client.query(
      `insert into local_sessions(profile_id, token_hash, expires_at)
       values ($1, $2, now() + interval '12 hours')`,
      [row.id, tokenHash],
    );
    await client.query(
      "delete from local_login_attempts where account_fingerprint = $1",
      [accountFingerprint],
    );
  });

  (await cookies()).set(sessionCookie, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: sessionLifetimeSeconds,
  });

  return toCurrentUser(row);
}

export async function setupLocalAdmin(
  email: string,
  fullName: string,
  password: string,
) {
  const passwordHash = await createLocalPasswordHash(password);
  const normalizedEmail = email.trim().toLowerCase();
  return withTransaction(async (client) => {
    await client.query("select pg_advisory_xact_lock(6102027)");
    const existingAccounts = await client.query<{ count: number }>(
      "select count(*)::int count from local_accounts",
    );
    if (existingAccounts.rows[0].count > 0) {
      throw new Error("Local administrator is already configured.");
    }

    const admin = await client.query<{ id: string }>(
      `select p.id
       from profiles p
       join user_roles ur on ur.user_id = p.id
       join roles r on r.id = ur.role_id
       where r.code = 'ADMIN' and p.active
       order by p.created_at
       limit 1`,
    );
    let userId = admin.rows[0]?.id;
    if (!userId) {
      const created = await client.query<{ id: string }>(
        `insert into auth.users(id, email, raw_user_meta_data)
         values (
           $1::uuid,
           $2::text,
           jsonb_build_object('full_name', $3::text)
         )
         returning id`,
        [randomUUID(), normalizedEmail, fullName.trim()],
      );
      userId = created.rows[0].id;
      await client.query(
        `insert into user_roles(user_id, role_id)
         select $1::uuid, id from roles where code = 'ADMIN'`,
        [userId],
      );
    }

    await client.query(
      `update profiles
       set full_name = $2, email = $3, updated_at = now()
       where id = $1`,
      [userId, fullName.trim(), normalizedEmail],
    );
    await client.query(
      "update auth.users set email = $2 where id = $1",
      [userId, normalizedEmail],
    );
    await client.query(
      `insert into local_accounts(profile_id, password_hash)
       values ($1, $2)`,
      [userId, passwordHash],
    );
    return { id: userId, email: normalizedEmail };
  });
}

export async function localLogout() {
  const cookieStore = await cookies();
  const token = cookieStore.get(sessionCookie)?.value;
  if (token) {
    await query(
      "update local_sessions set revoked_at = now() where token_hash = $1 and revoked_at is null",
      [hashSessionToken(token)],
    );
  }
  cookieStore.delete(sessionCookie);
}

export async function getLocalCurrentUser(): Promise<CurrentUser | null> {
  const token = (await cookies()).get(sessionCookie)?.value;
  if (!token) return null;
  const result = await query<{
    id: string;
    full_name: string;
    email: string;
    roles: UserRole[] | null;
  }>(
    `select p.id, p.full_name, p.email,
      array_agg(r.code) filter (where r.code is not null) roles
     from local_sessions ls
     join profiles p on p.id = ls.profile_id
     left join user_roles ur on ur.user_id = p.id
     left join roles r on r.id = ur.role_id
     where ls.token_hash = $1
       and ls.revoked_at is null
       and ls.expires_at > now()
       and p.active
     group by p.id`,
    [hashSessionToken(token)],
  );
  return result.rows[0] ? toCurrentUser(result.rows[0]) : null;
}

function toCurrentUser(row: {
  id: string;
  full_name: string;
  email: string;
  roles: UserRole[] | null;
}): CurrentUser {
  return {
    id: row.id,
    name: row.full_name,
    email: row.email,
    roles: row.roles ?? [],
  };
}

function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function fingerprint(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function ensureLoginAttemptsSchema(): Promise<void> {
  loginAttemptsSchema ??= query(`
    create table if not exists public.local_login_attempts (
      id bigint generated by default as identity primary key,
      account_fingerprint text not null,
      client_fingerprint text not null,
      attempted_at timestamptz not null default now()
    );
    create index if not exists local_login_attempts_account_idx
      on public.local_login_attempts(account_fingerprint, attempted_at desc);
    create index if not exists local_login_attempts_client_idx
      on public.local_login_attempts(client_fingerprint, attempted_at desc);
    alter table public.local_login_attempts enable row level security;
    revoke all on public.local_login_attempts from public, anon, authenticated;
  `).then(() => undefined);
  try {
    await loginAttemptsSchema;
  } catch (error) {
    loginAttemptsSchema = undefined;
    throw error;
  }
}
