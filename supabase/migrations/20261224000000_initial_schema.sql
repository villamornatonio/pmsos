create extension if not exists "pgcrypto";

create table public.roles (
  id smallserial primary key,
  code text not null unique check (code in ('ADMIN', 'WAREHOUSE', 'QC', 'TEAM_LEADER')),
  name text not null,
  created_at timestamptz not null default now()
);

insert into public.roles (code, name) values
  ('ADMIN', 'Administrator'),
  ('WAREHOUSE', 'Warehouse'),
  ('QC', 'Quality Control'),
  ('TEAM_LEADER', 'Team Leader');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete restrict,
  full_name text not null,
  email text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_roles (
  user_id uuid not null references public.profiles(id) on delete restrict,
  role_id smallint not null references public.roles(id) on delete restrict,
  assigned_at timestamptz not null default now(),
  assigned_by uuid references public.profiles(id) on delete restrict,
  primary key (user_id, role_id)
);

create table public.product_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  product_code text not null unique,
  name text not null,
  category_id uuid references public.product_categories(id) on delete restrict,
  description text,
  unit_of_measure text not null default 'kg',
  notes text,
  active boolean not null default true,
  variance_tolerance_kg numeric(14, 3) not null default 0.500
    check (variance_tolerance_kg >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.processing_batches (
  id uuid primary key default gen_random_uuid(),
  batch_number text not null unique,
  product_id uuid not null references public.products(id) on delete restrict,
  processed_at timestamptz not null,
  notes text,
  created_at timestamptz not null default now()
);

create table public.warehouse_bays (
  id uuid primary key default gen_random_uuid(),
  bay_number text not null unique,
  name text not null,
  description text,
  capacity_kg numeric(14, 3),
  active boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.container_types (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  code text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.inventory_containers (
  id uuid primary key default gen_random_uuid(),
  container_id text not null unique,
  product_id uuid not null references public.products(id) on delete restrict,
  batch_id uuid not null references public.processing_batches(id) on delete restrict,
  original_container_id uuid references public.inventory_containers(id) on delete restrict,
  container_type_id uuid not null references public.container_types(id) on delete restrict,
  original_weight_kg numeric(14, 3) not null check (original_weight_kg >= 0),
  current_weight_kg numeric(14, 3) not null check (current_weight_kg >= 0),
  bay_id uuid references public.warehouse_bays(id) on delete restrict,
  received_at timestamptz not null default now(),
  received_by uuid not null references public.profiles(id) on delete restrict,
  status text not null check (
    status in ('AVAILABLE', 'PARTIALLY_USED', 'RESERVED', 'EMPTY', 'QUARANTINED')
  ),
  notes text,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint container_weight_consistent check (
    current_weight_kg <= original_weight_kg
      and ((status = 'EMPTY' and current_weight_kg = 0)
        or (status <> 'EMPTY' and current_weight_kg > 0))
  )
);

create table public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  container_id uuid not null references public.inventory_containers(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  batch_id uuid not null references public.processing_batches(id) on delete restrict,
  movement_type text not null check (movement_type in (
    'STOCK_RECEIVED', 'STOCK_ISSUED', 'STOCK_RETURNED', 'STOCK_TRANSFERRED',
    'STOCK_REPACKED', 'STOCK_ADJUSTMENT', 'STOCK_WRITTEN_OFF',
    'PRODUCTION_CONSUMPTION', 'PRODUCTION_WASTE'
  )),
  quantity_kg numeric(14, 3) not null check (quantity_kg >= 0),
  source_bay_id uuid references public.warehouse_bays(id) on delete restrict,
  destination_bay_id uuid references public.warehouse_bays(id) on delete restrict,
  related_job_order_id uuid,
  related_production_session_id uuid,
  user_id uuid not null references public.profiles(id) on delete restrict,
  operation_key text not null unique,
  reason text,
  notes text,
  created_at timestamptz not null default now()
);

create table public.inventory_repacking (
  id uuid primary key default gen_random_uuid(),
  source_container_id uuid not null references public.inventory_containers(id) on delete restrict,
  total_weight_kg numeric(14, 3) not null check (total_weight_kg >= 0),
  destination_bay_id uuid not null references public.warehouse_bays(id) on delete restrict,
  user_id uuid not null references public.profiles(id) on delete restrict,
  notes text,
  created_at timestamptz not null default now()
);

create table public.inventory_repacking_items (
  id uuid primary key default gen_random_uuid(),
  repacking_id uuid not null references public.inventory_repacking(id) on delete restrict,
  container_id uuid not null unique references public.inventory_containers(id) on delete restrict,
  weight_kg numeric(14, 3) not null check (weight_kg > 0)
);

create table public.packaging_materials (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  sku text not null unique,
  description text,
  unit_of_measure text not null default 'unit',
  minimum_stock numeric(14, 3) not null default 0 check (minimum_stock >= 0),
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.packaging_inventory (
  material_id uuid primary key references public.packaging_materials(id) on delete restrict,
  quantity numeric(14, 3) not null default 0 check (quantity >= 0),
  version integer not null default 1,
  updated_at timestamptz not null default now()
);

create table public.packaging_movements (
  id uuid primary key default gen_random_uuid(),
  material_id uuid not null references public.packaging_materials(id) on delete restrict,
  movement_type text not null check (
    movement_type in ('RECEIVED', 'ISSUED', 'CONSUMED', 'ADJUSTMENT')
  ),
  quantity numeric(14, 3) not null check (quantity > 0),
  related_job_order_id uuid,
  user_id uuid not null references public.profiles(id) on delete restrict,
  operation_key text not null unique,
  notes text,
  created_at timestamptz not null default now()
);

create table public.job_orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique,
  customer text,
  product_id uuid not null references public.products(id) on delete restrict,
  required_kg numeric(14, 3) not null check (required_kg > 0),
  priority text not null check (priority in ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
  planned_start_at timestamptz not null,
  due_at timestamptz not null check (due_at >= planned_start_at),
  weight_per_box_kg numeric(14, 3) not null check (weight_per_box_kg > 0),
  boxes_per_pallet integer not null check (boxes_per_pallet > 0),
  instructions text,
  notes text,
  status text not null default 'DRAFT' check (status in (
    'DRAFT', 'AWAITING_STOCK', 'READY_FOR_PRODUCTION', 'IN_PROGRESS',
    'QC_PENDING', 'ON_HOLD', 'COMPLETED', 'CANCELLED'
  )),
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.job_order_materials (
  id uuid primary key default gen_random_uuid(),
  job_order_id uuid not null references public.job_orders(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  required_kg numeric(14, 3) not null check (required_kg > 0),
  unique (job_order_id, product_id)
);

create table public.job_order_packaging (
  id uuid primary key default gen_random_uuid(),
  job_order_id uuid not null references public.job_orders(id) on delete restrict,
  material_id uuid not null references public.packaging_materials(id) on delete restrict,
  required_quantity numeric(14, 3) not null check (required_quantity > 0),
  mandatory boolean not null default true,
  unique (job_order_id, material_id)
);

create table public.inventory_reservations (
  id uuid primary key default gen_random_uuid(),
  job_order_id uuid not null references public.job_orders(id) on delete restrict,
  container_id uuid not null references public.inventory_containers(id) on delete restrict,
  quantity_kg numeric(14, 3) not null check (quantity_kg > 0),
  reserved_by uuid not null references public.profiles(id) on delete restrict,
  released_at timestamptz,
  consumed_at timestamptz,
  unique (job_order_id, container_id)
);

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  start_time time not null,
  end_time time not null,
  active boolean not null default true
);

create table public.production_sessions (
  id uuid primary key default gen_random_uuid(),
  job_order_id uuid not null references public.job_orders(id) on delete restrict,
  production_date date not null,
  shift_id uuid not null references public.shifts(id) on delete restrict,
  qc_user_id uuid not null references public.profiles(id) on delete restrict,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  starting_weight_kg numeric(14, 3) not null default 0 check (starting_weight_kg >= 0),
  packed_kg numeric(14, 3) not null default 0 check (packed_kg >= 0),
  boxes_completed integer not null default 0 check (boxes_completed >= 0),
  pallets_completed integer not null default 0 check (pallets_completed >= 0),
  remaining_weight_kg numeric(14, 3) not null default 0 check (remaining_weight_kg >= 0),
  waste_kg numeric(14, 3) not null default 0 check (waste_kg >= 0),
  unexplained_variance_kg numeric(14, 3) not null default 0,
  notes text,
  status text not null default 'OPEN' check (status in ('OPEN', 'HANDOVER_SUBMITTED', 'CLOSED')),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.production_records (
  id uuid primary key default gen_random_uuid(),
  production_session_id uuid not null references public.production_sessions(id) on delete restrict,
  packed_kg numeric(14, 3) not null check (packed_kg > 0),
  boxes_completed integer not null check (boxes_completed >= 0),
  pallets_completed integer not null check (pallets_completed >= 0),
  recorded_at timestamptz not null default now(),
  recorded_by uuid not null references public.profiles(id) on delete restrict,
  operation_key text not null unique,
  notes text
);

create table public.production_container_usages (
  id uuid primary key default gen_random_uuid(),
  production_record_id uuid not null references public.production_records(id) on delete restrict,
  container_id uuid not null references public.inventory_containers(id) on delete restrict,
  starting_weight_kg numeric(14, 3) not null check (starting_weight_kg > 0),
  consumed_weight_kg numeric(14, 3) not null check (consumed_weight_kg > 0),
  remaining_weight_kg numeric(14, 3) not null check (remaining_weight_kg >= 0),
  unique (production_record_id, container_id),
  constraint production_usage_reconciles check (
    starting_weight_kg - consumed_weight_kg = remaining_weight_kg
  )
);

create table public.waste_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  requires_explanation boolean not null default false,
  active boolean not null default true
);

insert into public.waste_categories (name, requires_explanation) values
  ('Spillage', false),
  ('Damaged product', false),
  ('Handling loss', false),
  ('Processing loss', false),
  ('Contamination', false),
  ('Rejected product', false),
  ('Weighing discrepancy', false),
  ('Other', true);

create table public.production_waste (
  id uuid primary key default gen_random_uuid(),
  production_session_id uuid not null references public.production_sessions(id) on delete restrict,
  container_id uuid not null references public.inventory_containers(id) on delete restrict,
  category_id uuid not null references public.waste_categories(id) on delete restrict,
  weight_kg numeric(14, 3) not null check (weight_kg > 0),
  explanation text,
  recorded_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.production_variances (
  id uuid primary key default gen_random_uuid(),
  production_session_id uuid not null references public.production_sessions(id) on delete restrict,
  container_id uuid references public.inventory_containers(id) on delete restrict,
  starting_weight_kg numeric(14, 3) not null,
  packed_weight_kg numeric(14, 3) not null,
  remaining_weight_kg numeric(14, 3) not null,
  waste_weight_kg numeric(14, 3) not null,
  unexplained_variance_kg numeric(14, 3) not null,
  tolerance_kg numeric(14, 3) not null,
  explanation text,
  approval_status text not null default 'PENDING' check (
    approval_status in ('PENDING', 'APPROVED', 'REJECTED', 'WITHIN_TOLERANCE')
  ),
  reviewed_by uuid references public.profiles(id) on delete restrict,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.qc_shift_signoffs (
  id uuid primary key default gen_random_uuid(),
  production_session_id uuid not null unique references public.production_sessions(id) on delete restrict,
  packed_kg numeric(14, 3) not null,
  boxes_completed integer not null,
  pallets_completed integer not null,
  handover_notes text,
  signed_by uuid not null references public.profiles(id) on delete restrict,
  signed_at timestamptz not null default now()
);

create table public.qc_final_signoffs (
  id uuid primary key default gen_random_uuid(),
  job_order_id uuid not null unique references public.job_orders(id) on delete restrict,
  inspection_result text not null,
  packed_kg numeric(14, 3) not null,
  boxes_completed integer not null,
  pallets_completed integer not null,
  remaining_inventory_accounted boolean not null,
  notes text,
  signed_by uuid not null references public.profiles(id) on delete restrict,
  signed_at timestamptz not null default now()
);

create table public.application_settings (
  key text primary key,
  value jsonb not null,
  description text,
  updated_by uuid references public.profiles(id) on delete restrict,
  updated_at timestamptz not null default now()
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null,
  entity_id uuid,
  action text not null,
  user_id uuid references public.profiles(id) on delete restrict,
  before_data jsonb,
  after_data jsonb,
  operation_key text,
  ip_address inet,
  created_at timestamptz not null default now()
);

create index inventory_containers_bay_idx on public.inventory_containers(bay_id);
create index inventory_containers_product_idx on public.inventory_containers(product_id);
create index inventory_containers_batch_idx on public.inventory_containers(batch_id);
create index inventory_movements_container_idx on public.inventory_movements(container_id, created_at desc);
create index inventory_reservations_open_idx on public.inventory_reservations(container_id) where consumed_at is null and released_at is null;
create index job_orders_status_due_idx on public.job_orders(status, due_at);
create index production_sessions_job_idx on public.production_sessions(job_order_id, production_date);

alter table public.inventory_movements
  add constraint inventory_movements_job_fk
  foreign key (related_job_order_id) references public.job_orders(id) on delete restrict;
alter table public.inventory_movements
  add constraint inventory_movements_session_fk
  foreign key (related_production_session_id) references public.production_sessions(id) on delete restrict;
alter table public.packaging_movements
  add constraint packaging_movements_job_fk
  foreign key (related_job_order_id) references public.job_orders(id) on delete restrict;

create or replace function public.current_user_has_role(required_role text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    join public.profiles p on p.id = ur.user_id
    where ur.user_id = auth.uid()
      and r.code = required_role
      and p.active
  );
$$;

create or replace function public.current_user_is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_roles ur
    join public.profiles p on p.id = ur.user_id
    where ur.user_id = auth.uid() and p.active
  );
$$;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger profiles_updated before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger products_updated before update on public.products
  for each row execute function public.set_updated_at();
create trigger bays_updated before update on public.warehouse_bays
  for each row execute function public.set_updated_at();
create trigger containers_updated before update on public.inventory_containers
  for each row execute function public.set_updated_at();
create trigger job_orders_updated before update on public.job_orders
  for each row execute function public.set_updated_at();
create trigger production_sessions_updated before update on public.production_sessions
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles(id, full_name, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)),
    coalesce(new.email, '')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create or replace function public.claim_initial_admin()
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  result public.profiles;
  admin_role_id smallint;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  perform pg_advisory_xact_lock(6102026);

  if exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where r.code = 'ADMIN'
  ) then
    raise exception 'Initial administrator already configured';
  end if;

  select id into strict admin_role_id from public.roles where code = 'ADMIN';
  insert into public.user_roles(user_id, role_id)
  values (auth.uid(), admin_role_id);

  select * into strict result from public.profiles where id = auth.uid();
  return result;
end;
$$;

grant execute on function public.claim_initial_admin() to authenticated;
grant execute on function public.current_user_has_role(text) to authenticated;
grant execute on function public.current_user_is_staff() to authenticated;

alter table public.profiles enable row level security;
alter table public.roles enable row level security;
alter table public.user_roles enable row level security;
alter table public.product_categories enable row level security;
alter table public.products enable row level security;
alter table public.processing_batches enable row level security;
alter table public.warehouse_bays enable row level security;
alter table public.container_types enable row level security;
alter table public.inventory_containers enable row level security;
alter table public.inventory_movements enable row level security;
alter table public.packaging_materials enable row level security;
alter table public.packaging_inventory enable row level security;
alter table public.job_orders enable row level security;
alter table public.inventory_reservations enable row level security;
alter table public.shifts enable row level security;
alter table public.production_sessions enable row level security;
alter table public.production_records enable row level security;
alter table public.production_container_usages enable row level security;
alter table public.waste_categories enable row level security;
alter table public.production_waste enable row level security;
alter table public.production_variances enable row level security;
alter table public.qc_shift_signoffs enable row level security;
alter table public.qc_final_signoffs enable row level security;
alter table public.application_settings enable row level security;
alter table public.audit_logs enable row level security;

create policy "staff reads roles" on public.roles
  for select using (public.current_user_is_staff());
create policy "admin manages roles" on public.roles
  for all using (public.current_user_has_role('ADMIN'))
  with check (public.current_user_has_role('ADMIN'));

create policy "staff reads profiles" on public.profiles
  for select using (id = auth.uid() or public.current_user_has_role('ADMIN'));
create policy "admin manages profiles" on public.profiles
  for all using (public.current_user_has_role('ADMIN'))
  with check (public.current_user_has_role('ADMIN'));
create policy "user updates own profile" on public.profiles
  for update using (id = auth.uid())
  with check (id = auth.uid());

create policy "staff reads user roles" on public.user_roles
  for select using (public.current_user_is_staff());
create policy "admin manages user roles" on public.user_roles
  for all using (public.current_user_has_role('ADMIN'))
  with check (public.current_user_has_role('ADMIN'));

create policy "staff reads product categories" on public.product_categories
  for select using (public.current_user_is_staff());
create policy "admin manages product categories" on public.product_categories
  for all using (public.current_user_has_role('ADMIN'))
  with check (public.current_user_has_role('ADMIN'));
create policy "staff reads products" on public.products
  for select using (public.current_user_is_staff());
create policy "admin manages products" on public.products
  for all using (public.current_user_has_role('ADMIN'))
  with check (public.current_user_has_role('ADMIN'));
create policy "staff reads processing batches" on public.processing_batches
  for select using (public.current_user_is_staff());
create policy "warehouse receives batches" on public.processing_batches
  for insert with check (
    public.current_user_has_role('WAREHOUSE') or public.current_user_has_role('ADMIN')
  );

create policy "staff reads bays" on public.warehouse_bays
  for select using (public.current_user_is_staff());
create policy "admin manages bays" on public.warehouse_bays
  for all using (public.current_user_has_role('ADMIN'))
  with check (public.current_user_has_role('ADMIN'));
create policy "staff reads container types" on public.container_types
  for select using (public.current_user_is_staff());
create policy "admin manages container types" on public.container_types
  for all using (public.current_user_has_role('ADMIN'))
  with check (public.current_user_has_role('ADMIN'));

create policy "staff reads inventory containers" on public.inventory_containers
  for select using (public.current_user_is_staff());
create policy "warehouse and admin receive inventory" on public.inventory_containers
  for insert with check (
    public.current_user_has_role('WAREHOUSE') or public.current_user_has_role('ADMIN')
  );
create policy "staff reads inventory ledger" on public.inventory_movements
  for select using (public.current_user_is_staff());
create policy "staff reads reservations" on public.inventory_reservations
  for select using (public.current_user_is_staff());

create policy "staff reads packaging materials" on public.packaging_materials
  for select using (public.current_user_is_staff());
create policy "admin manages packaging materials" on public.packaging_materials
  for all using (public.current_user_has_role('ADMIN'))
  with check (public.current_user_has_role('ADMIN'));
create policy "staff reads packaging inventory" on public.packaging_inventory
  for select using (public.current_user_is_staff());

create policy "staff reads job orders" on public.job_orders
  for select using (public.current_user_is_staff());
create policy "admin manages job orders" on public.job_orders
  for all using (public.current_user_has_role('ADMIN'))
  with check (public.current_user_has_role('ADMIN'));
create policy "staff reads shifts" on public.shifts
  for select using (public.current_user_is_staff());

create policy "staff reads production sessions" on public.production_sessions
  for select using (public.current_user_is_staff());
create policy "qc manages own open production sessions" on public.production_sessions
  for all using (
    public.current_user_has_role('QC') and qc_user_id = auth.uid()
  )
  with check (
    public.current_user_has_role('QC')
    and qc_user_id = auth.uid()
    and status = 'OPEN'
  );
create policy "staff reads production records" on public.production_records
  for select using (public.current_user_is_staff());
create policy "staff reads production usage" on public.production_container_usages
  for select using (public.current_user_is_staff());
create policy "staff reads waste categories" on public.waste_categories
  for select using (public.current_user_is_staff());
create policy "staff reads production waste" on public.production_waste
  for select using (public.current_user_is_staff());
create policy "staff reads production variances" on public.production_variances
  for select using (
    public.current_user_is_staff()
  );

create policy "staff reads shift signoffs" on public.qc_shift_signoffs
  for select using (public.current_user_is_staff());
create policy "staff reads final signoffs" on public.qc_final_signoffs
  for select using (public.current_user_is_staff());
create policy "admin manages settings" on public.application_settings
  for all using (public.current_user_has_role('ADMIN'))
  with check (public.current_user_has_role('ADMIN'));
create policy "admin reads audit log" on public.audit_logs
  for select using (public.current_user_has_role('ADMIN'));

create view public.job_order_dashboard
with (security_invoker = true) as
select
  jo.id,
  jo.order_number,
  coalesce(jo.customer, 'Internal order') as customer,
  p.name as product_name,
  initcap(replace(jo.priority, '_', ' ')) as priority,
  case jo.priority when 'URGENT' then 1 when 'HIGH' then 2 when 'NORMAL' then 3 else 4 end as priority_rank,
  jo.required_kg,
  coalesce(pr.packed_kg, 0)::numeric(14, 3) as packed_kg,
  greatest(jo.required_kg - coalesce(pr.packed_kg, 0), 0)::numeric(14, 3) as remaining_kg,
  least(100, round((coalesce(pr.packed_kg, 0) / jo.required_kg) * 100, 1)) as progress,
  coalesce(pr.boxes_completed, 0) as boxes_completed,
  coalesce(pr.pallets_completed, 0) as pallets_completed,
  jo.due_at::date::text as due_date,
  s.name as current_shift,
  prof.full_name as qc_name,
  initcap(replace(jo.status, '_', ' ')) as status,
  qs.signed_at::text as last_handover
from public.job_orders jo
join public.products p on p.id = jo.product_id
left join lateral (
  select sum(ps.packed_kg) packed_kg, sum(ps.boxes_completed) boxes_completed,
         sum(ps.pallets_completed) pallets_completed, max(ps.updated_at) last_updated
  from public.production_sessions ps
  where ps.job_order_id = jo.id and ps.status in ('HANDOVER_SUBMITTED', 'CLOSED')
) pr on true
left join lateral (
  select ps.shift_id, ps.qc_user_id
  from public.production_sessions ps
  where ps.job_order_id = jo.id
  order by ps.started_at desc
  limit 1
) current_session on true
left join public.shifts s on s.id = current_session.shift_id
left join public.profiles prof on prof.id = current_session.qc_user_id
left join lateral (
  select q.signed_at
  from public.qc_shift_signoffs q
  join public.production_sessions ps on ps.id = q.production_session_id
  where ps.job_order_id = jo.id
  order by q.signed_at desc
  limit 1
) qs on true
where jo.status not in ('COMPLETED', 'CANCELLED');

create view public.warehouse_bay_dashboard
with (security_invoker = true) as
select
  b.id,
  b.bay_number,
  b.name,
  coalesce(sum(c.current_weight_kg) filter (where c.current_weight_kg > 0), 0) as available_kg,
  count(c.id) filter (where c.status <> 'EMPTY') as container_count,
  case
    when b.capacity_kg is null or b.capacity_kg = 0 then 0
    else least(100, round(coalesce(sum(c.current_weight_kg), 0) / b.capacity_kg * 100, 1))
  end as utilization,
  array_agg(distinct p.name) filter (where c.current_weight_kg > 0) as products,
  case
    when b.capacity_kg > 0 and coalesce(sum(c.current_weight_kg), 0) / b.capacity_kg >= .8 then 'Near capacity'
    when coalesce(sum(c.current_weight_kg), 0) = 0 then 'Low stock'
    else 'Operational'
  end as status
from public.warehouse_bays b
left join public.inventory_containers c on c.bay_id = b.id
left join public.products p on p.id = c.product_id
where b.active
group by b.id;

grant select on public.job_order_dashboard, public.warehouse_bay_dashboard to authenticated;

insert into public.application_settings(key, value, description) values
  ('timezone', '{"value":"Pacific/Auckland"}', 'Business-date timezone'),
  ('variance_tolerance_kg', '{"value":0.5}', 'Default unexplained weight tolerance'),
  ('qc_final_signoff_required', '{"value":true}', 'Require separate final QC sign-off'),
  ('default_boxes_per_pallet', '{"value":32}', 'Fallback boxes per pallet');
