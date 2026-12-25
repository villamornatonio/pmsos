create table public.local_accounts (
  profile_id uuid primary key references public.profiles(id) on delete restrict,
  password_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.local_sessions (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete restrict,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create index local_sessions_token_active_idx
  on public.local_sessions(token_hash)
  where revoked_at is null;

alter table public.local_accounts enable row level security;
alter table public.local_sessions enable row level security;
revoke all on public.local_accounts from public, anon, authenticated;
revoke all on public.local_sessions from public, anon, authenticated;

create trigger local_accounts_updated before update on public.local_accounts
  for each row execute function public.set_updated_at();
