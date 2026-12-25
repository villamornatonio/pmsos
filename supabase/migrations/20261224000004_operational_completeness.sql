create table public.idempotent_operations (
  operation_key text primary key,
  section text not null,
  action text not null,
  entity_id uuid,
  result jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.inventory_reservations
  add column if not exists consumed_kg numeric(14, 3) not null default 0;

alter table public.inventory_reservations
  add constraint inventory_reservations_consumed_valid
  check (consumed_kg >= 0 and consumed_kg <= quantity_kg);

alter table public.inventory_repacking
  add column if not exists operation_key text unique;

alter table public.production_variances
  add column if not exists recorded_by uuid references public.profiles(id) on delete restrict;

create table public.packaging_reservations (
  id uuid primary key default gen_random_uuid(),
  job_order_id uuid not null references public.job_orders(id) on delete restrict,
  material_id uuid not null references public.packaging_materials(id) on delete restrict,
  quantity numeric(14, 3) not null check (quantity > 0),
  reserved_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  consumed_at timestamptz,
  released_at timestamptz,
  unique (job_order_id, material_id)
);

create table public.production_leftovers (
  id uuid primary key default gen_random_uuid(),
  production_session_id uuid not null references public.production_sessions(id) on delete restrict,
  source_container_id uuid not null references public.inventory_containers(id) on delete restrict,
  container_id uuid references public.inventory_containers(id) on delete restrict,
  weight_kg numeric(14, 3) not null check (weight_kg >= 0),
  recorded_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.qc_inspections (
  id uuid primary key default gen_random_uuid(),
  production_session_id uuid references public.production_sessions(id) on delete restrict,
  job_order_id uuid references public.job_orders(id) on delete restrict,
  inspection_type text not null check (inspection_type in ('SHIFT', 'FINAL')),
  result text not null check (result in ('PASS', 'FAIL', 'CONDITIONAL')),
  notes text,
  inspected_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  check (production_session_id is not null or job_order_id is not null)
);

create table public.qc_variance_approvals (
  id uuid primary key default gen_random_uuid(),
  variance_id uuid not null unique references public.production_variances(id) on delete restrict,
  decision text not null check (decision in ('APPROVED', 'REJECTED')),
  notes text,
  reviewed_by uuid not null references public.profiles(id) on delete restrict,
  reviewed_at timestamptz not null default now(),
  constraint rejection_requires_notes check (
    decision <> 'REJECTED' or nullif(trim(coalesce(notes, '')), '') is not null
  )
);

create index packaging_reservations_open_idx
  on public.packaging_reservations(material_id)
  where consumed_at is null and released_at is null;

alter table public.idempotent_operations enable row level security;
alter table public.packaging_reservations enable row level security;
alter table public.production_leftovers enable row level security;
alter table public.qc_inspections enable row level security;
alter table public.qc_variance_approvals enable row level security;

create policy "admin reads idempotent operations" on public.idempotent_operations
  for select using (public.current_user_has_role('ADMIN'));
create policy "staff reads packaging reservations" on public.packaging_reservations
  for select using (public.current_user_is_staff());
create policy "staff reads production leftovers" on public.production_leftovers
  for select using (public.current_user_is_staff());
create policy "staff reads qc inspections" on public.qc_inspections
  for select using (public.current_user_is_staff());
create policy "staff reads variance approvals" on public.qc_variance_approvals
  for select using (public.current_user_is_staff());

create or replace function public.record_production_consumption(
  p_job_order_id uuid,
  p_session_id uuid,
  p_operation_key text,
  p_packed_kg numeric,
  p_boxes integer,
  p_pallets integer,
  p_usages jsonb,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_record_id uuid;
  v_container record;
  v_usage jsonb;
  v_session public.production_sessions%rowtype;
  v_job public.job_orders%rowtype;
  v_category_id uuid;
  v_start numeric;
  v_packed numeric;
  v_waste numeric;
  v_actual_remaining numeric;
  v_variance numeric;
  v_deducted numeric;
  v_packed_total numeric := 0;
  v_waste_total numeric := 0;
  v_remaining_total numeric := 0;
  v_variance_total numeric := 0;
  v_tolerance numeric;
begin
  if not public.current_user_has_role('QC') and not public.current_user_has_role('ADMIN') then
    raise exception 'QC or administrator role required';
  end if;

  select id into v_record_id
  from public.production_records
  where operation_key = p_operation_key;
  if found then
    return v_record_id;
  end if;

  select * into v_session
  from public.production_sessions
  where id = p_session_id and job_order_id = p_job_order_id
  for update;
  if not found or v_session.status <> 'OPEN' then
    raise exception 'Production session is not open';
  end if;
  if v_session.qc_user_id <> auth.uid() and not public.current_user_has_role('ADMIN') then
    raise exception 'QC operator does not own this session';
  end if;

  select * into v_job
  from public.job_orders
  where id = p_job_order_id
  for update;
  if not found or v_job.status in ('COMPLETED', 'CANCELLED') then
    raise exception 'Job order is not open';
  end if;

  if p_packed_kg <= 0 or p_boxes < 0 or p_pallets < 0 then
    raise exception 'Invalid production quantities';
  end if;
  if p_usages is null or jsonb_typeof(p_usages) <> 'array'
    or jsonb_array_length(p_usages) = 0 then
    raise exception 'At least one inventory container is required';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_usages) usage
    group by usage ->> 'container_id'
    having count(*) > 1
  ) then
    raise exception 'A container may appear only once in a production record';
  end if;

  perform 1
  from public.inventory_containers ic
  join jsonb_array_elements(p_usages) usage
    on ic.id = (usage ->> 'container_id')::uuid
  order by ic.id
  for update;

  select variance_tolerance_kg into v_tolerance
  from public.products where id = v_job.product_id;

  insert into public.production_records(
    production_session_id, packed_kg, boxes_completed, pallets_completed,
    recorded_by, operation_key, notes
  ) values (
    p_session_id, p_packed_kg, p_boxes, p_pallets,
    auth.uid(), p_operation_key, p_notes
  ) returning id into v_record_id;

  for v_usage in select value from jsonb_array_elements(p_usages)
  loop
    select * into v_container
    from public.inventory_containers
    where id = (v_usage ->> 'container_id')::uuid;
    if not found then
      raise exception 'Inventory container not found';
    end if;
    if v_container.product_id <> v_job.product_id then
      raise exception 'Container product does not match the job order';
    end if;
    if v_container.status in ('EMPTY', 'QUARANTINED') then
      raise exception 'Container % is not available', v_container.container_id;
    end if;

    v_start := v_container.current_weight_kg;
    v_packed := coalesce((v_usage ->> 'packed_kg')::numeric, 0);
    v_waste := coalesce((v_usage ->> 'waste_kg')::numeric, 0);
    if v_packed = 0 and v_waste = 0 then
      v_packed := (v_usage ->> 'used_kg')::numeric;
    end if;
    if v_packed < 0 or v_waste < 0 then
      raise exception 'Packed and waste quantities cannot be negative';
    end if;

    v_actual_remaining := coalesce(
      (v_usage ->> 'remaining_kg')::numeric,
      v_start - v_packed - v_waste
    );
    if v_actual_remaining < 0 or v_actual_remaining > v_start then
      raise exception 'Invalid remaining weight for container %', v_container.container_id;
    end if;

    v_variance := v_start - v_packed - v_waste - v_actual_remaining;
    v_deducted := v_start - v_actual_remaining;
    if v_deducted > v_start then
      raise exception 'Insufficient stock in container %', v_container.container_id;
    end if;

    update public.inventory_containers
    set current_weight_kg = v_actual_remaining,
        status = case when v_actual_remaining = 0 then 'EMPTY' else 'PARTIALLY_USED' end,
        version = version + 1
    where id = v_container.id;

    insert into public.production_container_usages(
      production_record_id, container_id, starting_weight_kg,
      consumed_weight_kg, remaining_weight_kg
    ) values (
      v_record_id, v_container.id, v_start, v_deducted, v_actual_remaining
    );

    if v_packed > 0 then
      insert into public.inventory_movements(
        container_id, product_id, batch_id, movement_type, quantity_kg,
        source_bay_id, related_job_order_id, related_production_session_id,
        user_id, operation_key, reason
      ) values (
        v_container.id, v_container.product_id, v_container.batch_id,
        'PRODUCTION_CONSUMPTION', v_packed, v_container.bay_id,
        p_job_order_id, p_session_id, auth.uid(),
        p_operation_key || ':consumption:' || v_container.id::text, p_notes
      );
    end if;

    if v_waste > 0 then
      select id into v_category_id
      from public.waste_categories
      where lower(name) = lower(coalesce(v_usage ->> 'waste_category', 'Other'));
      if not found then
        raise exception 'Waste category was not found';
      end if;
      if lower(coalesce(v_usage ->> 'waste_category', '')) = 'other'
        and nullif(trim(coalesce(v_usage ->> 'waste_explanation', '')), '') is null then
        raise exception 'Other waste requires an explanation';
      end if;

      insert into public.production_waste(
        production_session_id, container_id, category_id, weight_kg,
        explanation, recorded_by
      ) values (
        p_session_id, v_container.id, v_category_id, v_waste,
        coalesce(v_usage ->> 'waste_explanation', p_notes), auth.uid()
      );
      insert into public.inventory_movements(
        container_id, product_id, batch_id, movement_type, quantity_kg,
        source_bay_id, related_job_order_id, related_production_session_id,
        user_id, operation_key, reason
      ) values (
        v_container.id, v_container.product_id, v_container.batch_id,
        'PRODUCTION_WASTE', v_waste, v_container.bay_id,
        p_job_order_id, p_session_id, auth.uid(),
        p_operation_key || ':waste:' || v_container.id::text,
        coalesce(v_usage ->> 'waste_explanation', p_notes)
      );
    end if;

    if abs(v_variance) > 0.0001 then
      if abs(v_variance) > v_tolerance
        and nullif(trim(coalesce(v_usage ->> 'variance_explanation', '')), '') is null then
        raise exception 'Variance explanation is required above tolerance';
      end if;
      insert into public.production_variances(
        production_session_id, container_id, starting_weight_kg,
        packed_weight_kg, remaining_weight_kg, waste_weight_kg,
        unexplained_variance_kg, tolerance_kg, explanation,
        approval_status, recorded_by
      ) values (
        p_session_id, v_container.id, v_start, v_packed, v_actual_remaining,
        v_waste, v_variance, v_tolerance, v_usage ->> 'variance_explanation',
        case when abs(v_variance) > v_tolerance then 'PENDING' else 'WITHIN_TOLERANCE' end,
        auth.uid()
      );
      insert into public.inventory_movements(
        container_id, product_id, batch_id, movement_type, quantity_kg,
        source_bay_id, related_job_order_id, related_production_session_id,
        user_id, operation_key, reason
      ) values (
        v_container.id, v_container.product_id, v_container.batch_id,
        'STOCK_ADJUSTMENT', abs(v_variance), v_container.bay_id,
        p_job_order_id, p_session_id, auth.uid(),
        p_operation_key || ':variance:' || v_container.id::text,
        'Unexplained variance: ' || coalesce(v_usage ->> 'variance_explanation', '')
      );
    end if;

    update public.inventory_reservations
    set consumed_kg = least(quantity_kg, consumed_kg + v_packed + v_waste),
        consumed_at = case
          when consumed_kg + v_packed + v_waste >= quantity_kg then now()
          else consumed_at
        end
    where job_order_id = p_job_order_id
      and container_id = v_container.id
      and released_at is null
      and consumed_at is null;

    v_packed_total := v_packed_total + v_packed;
    v_waste_total := v_waste_total + v_waste;
    v_remaining_total := v_remaining_total + v_actual_remaining;
    v_variance_total := v_variance_total + v_variance;
  end loop;

  if v_packed_total <> p_packed_kg then
    raise exception 'Packed kilograms must equal container packed totals';
  end if;
  if exists (
    select 1 from (
      select coalesce(sum(pr.packed_kg), 0) existing
      from public.production_records pr
      join public.production_sessions ps on ps.id = pr.production_session_id
      where ps.job_order_id = p_job_order_id and pr.id <> v_record_id
    ) totals
    where totals.existing + p_packed_kg > v_job.required_kg
  ) then
    raise exception 'Production would exceed the job order requirement';
  end if;

  update public.production_sessions
  set starting_weight_kg = starting_weight_kg + v_packed_total + v_waste_total + v_variance_total + v_remaining_total,
      packed_kg = packed_kg + v_packed_total,
      boxes_completed = boxes_completed + p_boxes,
      pallets_completed = pallets_completed + p_pallets,
      remaining_weight_kg = remaining_weight_kg + v_remaining_total,
      waste_kg = waste_kg + v_waste_total,
      unexplained_variance_kg = unexplained_variance_kg + v_variance_total,
      version = version + 1
  where id = p_session_id;

  update public.job_orders
  set status = 'IN_PROGRESS'
  where id = p_job_order_id and status in ('READY_FOR_PRODUCTION', 'IN_PROGRESS');

  insert into public.audit_logs(
    entity_type, entity_id, action, user_id, after_data, operation_key
  ) values (
    'production_record', v_record_id, 'CREATE', auth.uid(),
    jsonb_build_object(
      'packed_kg', v_packed_total,
      'waste_kg', v_waste_total,
      'variance_kg', v_variance_total,
      'boxes', p_boxes,
      'pallets', p_pallets
    ),
    p_operation_key
  );

  return v_record_id;
end;
$$;

create or replace function public.repack_inventory_container(
  p_source_container_id uuid,
  p_destination_bay_id uuid,
  p_operation_key text,
  p_items jsonb,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source public.inventory_containers%rowtype;
  v_repacking_id uuid;
  v_item jsonb;
  v_total numeric;
  v_remaining numeric;
  v_new_container_id uuid;
  v_box_type_id uuid;
begin
  if not public.current_user_has_role('QC')
    and not public.current_user_has_role('WAREHOUSE')
    and not public.current_user_has_role('ADMIN') then
    raise exception 'QC, warehouse or administrator role required';
  end if;

  select id into v_repacking_id
  from public.inventory_repacking
  where operation_key = p_operation_key;
  if found then
    return v_repacking_id;
  end if;

  select * into v_source
  from public.inventory_containers
  where id = p_source_container_id
  for update;
  if not found then
    raise exception 'Source inventory container not found';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
    or jsonb_array_length(p_items) = 0 then
    raise exception 'At least one destination container is required';
  end if;

  select sum((item ->> 'weight_kg')::numeric) into v_total
  from jsonb_array_elements(p_items) item;
  if v_total <= 0 or v_total > v_source.current_weight_kg then
    raise exception 'Repacking quantity exceeds source container stock';
  end if;
  v_remaining := v_source.current_weight_kg - v_total;

  select id into strict v_box_type_id
  from public.container_types
  where code = 'BOX';

  insert into public.inventory_repacking(
    source_container_id, total_weight_kg, destination_bay_id,
    user_id, notes, operation_key
  ) values (
    p_source_container_id, v_total, p_destination_bay_id,
    auth.uid(), p_notes, p_operation_key
  ) returning id into v_repacking_id;

  update public.inventory_containers
  set current_weight_kg = v_remaining,
      status = case when v_remaining = 0 then 'EMPTY' else 'PARTIALLY_USED' end,
      version = version + 1
  where id = p_source_container_id;

  insert into public.inventory_movements(
    container_id, product_id, batch_id, movement_type, quantity_kg,
    source_bay_id, destination_bay_id, user_id, operation_key, reason
  ) values (
    p_source_container_id, v_source.product_id, v_source.batch_id,
    'STOCK_REPACKED', v_total, v_source.bay_id, p_destination_bay_id,
    auth.uid(), p_operation_key || ':source', p_notes
  );

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    insert into public.inventory_containers(
      container_id, product_id, batch_id, original_container_id,
      container_type_id, original_weight_kg, current_weight_kg,
      bay_id, received_by, status
    ) values (
      v_item ->> 'container_id', v_source.product_id, v_source.batch_id,
      p_source_container_id, v_box_type_id,
      (v_item ->> 'weight_kg')::numeric, (v_item ->> 'weight_kg')::numeric,
      p_destination_bay_id, auth.uid(), 'AVAILABLE'
    ) returning id into v_new_container_id;

    insert into public.inventory_repacking_items(
      repacking_id, container_id, weight_kg
    ) values (
      v_repacking_id, v_new_container_id, (v_item ->> 'weight_kg')::numeric
    );
    insert into public.inventory_movements(
      container_id, product_id, batch_id, movement_type, quantity_kg,
      source_bay_id, destination_bay_id, user_id, operation_key, reason
    ) values (
      v_new_container_id, v_source.product_id, v_source.batch_id,
      'STOCK_TRANSFERRED', (v_item ->> 'weight_kg')::numeric,
      v_source.bay_id, p_destination_bay_id, auth.uid(),
      p_operation_key || ':destination:' || v_new_container_id::text,
      'Created from ' || v_source.container_id
    );
  end loop;

  insert into public.audit_logs(
    entity_type, entity_id, action, user_id, after_data, operation_key
  ) values (
    'inventory_repacking', v_repacking_id, 'CREATE', auth.uid(),
    jsonb_build_object('source_container_id', p_source_container_id, 'total_kg', v_total),
    p_operation_key
  );

  return v_repacking_id;
end;
$$;

create or replace function public.review_production_variance(
  p_variance_id uuid,
  p_decision text,
  p_notes text,
  p_operation_key text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_variance public.production_variances%rowtype;
  v_approval_id uuid;
begin
  if not public.current_user_has_role('TEAM_LEADER')
    and not public.current_user_has_role('ADMIN') then
    raise exception 'Team leader or administrator role required';
  end if;
  if p_decision not in ('APPROVED', 'REJECTED') then
    raise exception 'Invalid variance decision';
  end if;
  if p_decision = 'REJECTED' and nullif(trim(p_notes), '') is null then
    raise exception 'A rejection explanation is required';
  end if;

  select * into v_variance
  from public.production_variances
  where id = p_variance_id
  for update;
  if not found or v_variance.approval_status not in ('PENDING', 'WITHIN_TOLERANCE') then
    raise exception 'Variance is not awaiting review';
  end if;

  insert into public.qc_variance_approvals(
    variance_id, decision, notes, reviewed_by
  ) values (
    v_variance.id, p_decision, p_notes, auth.uid()
  ) returning id into v_approval_id;

  update public.production_variances
  set approval_status = p_decision, reviewed_by = auth.uid(), reviewed_at = now()
  where id = v_variance.id;

  insert into public.audit_logs(
    entity_type, entity_id, action, user_id, before_data, after_data, operation_key
  ) values (
    'production_variance', v_variance.id, 'REVIEW', auth.uid(),
    to_jsonb(v_variance), jsonb_build_object('decision', p_decision, 'notes', p_notes),
    p_operation_key
  );

  return v_approval_id;
end;
$$;

grant execute on function public.record_production_consumption(uuid, uuid, text, numeric, integer, integer, jsonb, text) to authenticated;
grant execute on function public.repack_inventory_container(uuid, uuid, text, jsonb, text) to authenticated;
grant execute on function public.review_production_variance(uuid, text, text, text) to authenticated;
