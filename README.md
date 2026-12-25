# Forage Production OS

Reference-inspired warehouse, inventory and production management for pet food manufacturing. The application uses Next.js App Router, TypeScript, Tailwind CSS, Supabase PostgreSQL/Auth and RLS.

## Architecture

```text
src/app                 App Router pages and layouts
src/components          Shell, operational dashboard and module UI
src/lib/data            Server-side dashboard data access
src/lib/operations      Inventory and production accounting rules
src/lib/supabase        SSR and browser Supabase clients
supabase/migrations     Normalized schema, RLS and transactional functions
supabase/seed.sql       Safe development reference data
```

Server components read Supabase; transactionally sensitive operations run in PostgreSQL security-definer functions after role checks. The browser receives only the anon Supabase key. The service-role key remains server-only and is not required by the current UI.

## Business invariants

- Inventory belongs to a physical container, not only to a product.
- Weights use PostgreSQL `NUMERIC(14,3)` and never float columns.
- Stock cannot be negative and empty containers retain their history.
- A movement ledger records every inventory change.
- Production is recorded by job order and shift.
- Shift handover and final order QC are separate sign-offs.
- Waste and unexplained variance remain separate.
- Repacking accounts for the exact source weight and preserves batch/source identity.
- Idempotency operation keys prevent duplicate production deductions.
- Critical workflows lock rows and commit data, ledger entries and audit records atomically.

## Implementation phases

1. **Foundation:** Next.js application, role-aware Supabase clients and visual system.
2. **Master data:** products, categories, bays, containers and packaging.
3. **Inventory:** receive, move, reserve, return, adjust, write off, consume and repack containers transactionally.
4. **Planning:** job orders, packaging requirements, availability checks and conflict-safe reservations.
5. **Production:** multi-container sessions, packed/waste reconciliation and cumulative progress.
6. **QC:** shift handovers, variance review, final inspection and completion control.
7. **Live operations:** role-aware dashboards, Realtime subscriptions and filtered CSV reports.
8. **Hardening:** PostgreSQL integration tests, RLS checks, idempotency and user administration.

The application foundation, normalized database, live dashboard subscriptions, user invitations, settings administration and transactional workflows are implemented. Seeded content is visibly labeled and is replaced by live Postgres or Supabase records when a database is configured.

## Local development

### Docker shortcuts

```bash
./start
./stop
```

`./start` builds the current source, recreates the containers, waits for PostgreSQL,
and verifies `http://localhost:3002/`. `./stop` removes the containers while
preserving the database volume.

Local Docker mode requires authentication. On the first run, `./start` generates
a unique PostgreSQL password and a one-time installation token in the ignored
`.env.local` file. Visit `http://localhost:3002/setup` and enter the generated
`INSTALLATION_TOKEN` to create the first administrator. The development seed
contains operational profiles and business data, but no usable application
passwords. Administrators can then create the other role-specific accounts from
the user administration screen.

### Next.js development server

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`. Set `DATABASE_URL` (or `DB_URL`) to use direct
PostgreSQL data access and local authentication. Set `DB_SSLMODE=require` for
hosted PostgreSQL providers that require encrypted connections. This matches
PostgreSQL's `require` mode: TLS is required without server-certificate
verification. For verified TLS, set `DB_SSLMODE=verify-full` and provide the
provider root certificate in `DB_SSL_CA` (or base64-encode it in
`DB_SSL_CA_BASE64`).

## Local Postgres with operational data

The repository includes a Docker-initialized Postgres 16 schema and a reproducible operational data snapshot in `docker/postgres/init/`.

```bash
docker compose up -d postgres
npm run dev
```

When `./start` has generated `.env.local`, the local connection uses the
`DATABASE_URL` from that file. The repository example deliberately does not
contain a usable database password:

```text
postgresql://pms:<generated-password>@localhost:5434/pms
```

The full Docker application is available at `http://localhost:3002`; Compose maps the
container's port 3000 to host port 3002.

The snapshot includes users, products, batches, bays, containers, packaging, job
orders and production sessions. App sessions are not persisted in source.

It also contains 31 days of completed production, shift handover and final QC
history so dashboard graphs and date-filtered reports have meaningful variation.

Initialization scripts run only for a new Docker volume. The current normalized schema uses a versioned `pms_postgres_v2_data` volume so existing legacy local data is preserved. To intentionally rebuild the current snapshot:

```bash
docker compose rm -sf postgres
docker volume rm pms_pms_postgres_v2_data
docker compose up -d postgres
```

All data mutations run through `/api/operations` on the server. Local mode commits directly to PostgreSQL; managed mode verifies the Supabase user and calls the role-checked `execute_operational_action` transaction. Managed user invitations additionally require the server-only `SUPABASE_SERVICE_ROLE_KEY`.

Mutation requests can include an `X-Operation-Key` header. PostgreSQL records the key so a retried request returns the original result without applying the mutation twice.

## Initial administrator

1. Apply all migrations.
2. Configure Supabase email/password auth, the project URL, and the server-only
   `SUPABASE_SERVICE_ROLE_KEY`.
3. Generate a high-entropy `INSTALLATION_TOKEN` in the server environment.
4. Visit `/setup` and create the first administrator using that token.
5. Once an administrator exists, public bootstrap is closed and the
   `claim_initial_admin` RPC cannot be executed by application roles.
6. Later users must be invited and assigned roles by an administrator.

Do not configure administrator credentials in environment variables or source code.

## Quality checks

```bash
npm run test
npm run typecheck
npm run lint
npm run build
npm run test:e2e
```

End-to-end tests require the seeded Docker application at
`http://localhost:3002`. Provision dedicated role-specific test accounts first,
then set `E2E_PASSWORD` (and `E2E_BASE_URL` when using another instance).

PostgreSQL integration tests are skipped unless a test database URL is supplied:

```bash
PMS_TEST_DATABASE_URL="$DATABASE_URL" npm run test
```

## Vercel and Supabase

1. Create a Supabase project and apply `supabase/migrations`.
2. Run `supabase/seed.sql` for development reference data if desired.
3. Add `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and the server-only `SUPABASE_SERVICE_ROLE_KEY` to Vercel.
4. Set the production auth redirect URL to the Vercel domain.
5. Deploy the repository; no persistent local filesystem is required.
6. Never expose `SUPABASE_SERVICE_ROLE_KEY` with a `NEXT_PUBLIC_` prefix.
7. Do not set `DATABASE_URL` or `DB_URL` in the managed Supabase Auth deployment.
8. For direct Supabase PostgreSQL connections, the app automatically switches
   the session-pooler port `5432` to the transaction-pooler port `6543` and uses
   a maximum of three idle-closing connections per serverless instance.
   `DATABASE_POOL_SIZE` can reduce this to one or two on smaller Supabase plans.

## Docker

```bash
docker compose --env-file .env.local up --build
```

The app uses a standalone Next.js image and is compatible with Vercel's serverless runtime. PostgreSQL remains Supabase-managed in production.
