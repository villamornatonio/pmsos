create table if not exists public.job_order_assignments (
  job_order_id uuid primary key references public.job_orders(id) on delete restrict,
  qc_user_id uuid not null references public.profiles(id) on delete restrict,
  shift_id uuid not null references public.shifts(id) on delete restrict,
  assigned_by uuid not null references public.profiles(id) on delete restrict,
  assigned_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.job_order_assignments enable row level security;

drop policy if exists "staff reads job assignments" on public.job_order_assignments;
drop policy if exists "admin manages job assignments" on public.job_order_assignments;
drop trigger if exists job_order_assignments_updated on public.job_order_assignments;

create policy "staff reads job assignments" on public.job_order_assignments
  for select using (public.current_user_is_staff());
create policy "admin manages job assignments" on public.job_order_assignments
  for all using (public.current_user_has_role('ADMIN'))
  with check (public.current_user_has_role('ADMIN'));

create trigger job_order_assignments_updated before update on public.job_order_assignments
  for each row execute function public.set_updated_at();

create or replace view public.job_order_dashboard
with (security_invoker = true) as
select
  jo.id,
  jo.order_number,
  coalesce(jo.customer, 'Internal order') as customer,
  p.name as product_name,
  initcap(replace(jo.priority, '_', ' ')) as priority,
  case jo.priority
    when 'URGENT' then 1
    when 'HIGH' then 2
    when 'NORMAL' then 3
    else 4
  end as priority_rank,
  jo.required_kg,
  coalesce(production.packed_kg, 0)::numeric(14, 3) as packed_kg,
  greatest(jo.required_kg - coalesce(production.packed_kg, 0), 0)::numeric(14, 3) as remaining_kg,
  least(100, round((coalesce(production.packed_kg, 0) / jo.required_kg) * 100, 1)) as progress,
  coalesce(production.boxes_completed, 0) as boxes_completed,
  coalesce(production.pallets_completed, 0) as pallets_completed,
  jo.due_at::date::text as due_date,
  coalesce(shift.name, assigned_shift.name) as current_shift,
  coalesce(prof.full_name, assigned_qc.full_name) as qc_name,
  initcap(replace(jo.status, '_', ' ')) as status,
  signoff.signed_at::text as last_handover,
  coalesce(product_stock.on_hand_kg, 0)::numeric(14, 3) as product_on_hand_kg,
  coalesce(order_reservations.reserved_kg, 0)::numeric(14, 3) as product_reserved_kg,
  coalesce(product_stock.reserved_other_kg, 0)::numeric(14, 3) as product_reserved_other_kg,
  greatest(
    coalesce(product_stock.on_hand_kg, 0)
      - coalesce(product_stock.reserved_other_kg, 0)
      - greatest(jo.required_kg - coalesce(production.packed_kg, 0), 0),
    0
  )::numeric(14, 3) as product_surplus_kg,
  (
    greatest(
      coalesce(product_stock.on_hand_kg, 0)
        - coalesce(product_stock.reserved_other_kg, 0),
      0
    )
      >= greatest(jo.required_kg - coalesce(production.packed_kg, 0), 0)
  ) as product_ready,
  case
    when packaging_summary.requirement_count = 0 then 'NOT_CONFIGURED'
    when packaging_summary.shortage_count > 0 then 'SHORTAGE'
    else 'READY'
  end as packaging_status,
  coalesce(packaging_summary.requirement_count, 0) as packaging_requirement_count,
  coalesce(packaging_summary.shortage_count, 0) as packaging_shortage_count,
  coalesce(packaging_summary.requirements, '[]'::jsonb) as packaging_requirements,
  coalesce(order_shift_summary.shifts, '[]'::jsonb) as shift_summary,
  jo.planned_start_at::text as planned_start_at,
  jo.weight_per_box_kg,
  jo.boxes_per_pallet,
  jo.instructions,
  jo.notes,
  current_session.session_number as current_session_number,
  coalesce(current_session.status = 'OPEN', false) as current_session_open
from public.job_orders jo
join public.products p on p.id = jo.product_id
left join lateral (
  select
    sum(ps.packed_kg) as packed_kg,
    sum(ps.boxes_completed) as boxes_completed,
    sum(ps.pallets_completed) as pallets_completed
  from public.production_sessions ps
  where ps.job_order_id = jo.id
) production on true
left join lateral (
  select ps.id, ps.session_number, ps.status, ps.shift_id, ps.qc_user_id
  from public.production_sessions ps
  where ps.job_order_id = jo.id
  order by ps.started_at desc
  limit 1
) current_session on true
left join public.shifts shift on shift.id = current_session.shift_id
left join public.profiles prof on prof.id = current_session.qc_user_id
left join public.job_order_assignments assignment on assignment.job_order_id = jo.id
left join public.shifts assigned_shift on assigned_shift.id = assignment.shift_id
left join public.profiles assigned_qc on assigned_qc.id = assignment.qc_user_id
left join lateral (
  select q.signed_at
  from public.qc_shift_signoffs q
  join public.production_sessions ps on ps.id = q.production_session_id
  where ps.job_order_id = jo.id
  order by q.signed_at desc
  limit 1
) signoff on true
left join lateral (
  select
    coalesce(sum(ic.current_weight_kg), 0) as on_hand_kg,
    coalesce(sum(open_reservations.reserved_kg), 0) as reserved_other_kg
  from public.inventory_containers ic
  left join lateral (
    select sum(ir.quantity_kg - ir.consumed_kg) as reserved_kg
    from public.inventory_reservations ir
    where ir.container_id = ic.id
      and ir.job_order_id <> jo.id
      and ir.released_at is null
      and ir.consumed_at is null
  ) open_reservations on true
  where ic.product_id = jo.product_id
    and ic.status not in ('EMPTY', 'QUARANTINED')
) product_stock on true
left join lateral (
  select coalesce(sum(ir.quantity_kg - ir.consumed_kg), 0) as reserved_kg
  from public.inventory_reservations ir
  where ir.job_order_id = jo.id
    and ir.released_at is null
    and ir.consumed_at is null
) order_reservations on true
left join lateral (
  select
    count(*) as requirement_count,
    count(*) filter (
      where requirement.available_quantity
        - requirement.other_reserved_quantity
        - requirement.required_quantity < 0
    ) as shortage_count,
    jsonb_agg(
      jsonb_build_object(
        'materialId', requirement.material_id,
        'name', requirement.material_name,
        'sku', requirement.sku,
        'required', requirement.required_quantity,
        'available', requirement.available_quantity,
        'reserved', requirement.order_reserved_quantity,
        'shortage', greatest(
          requirement.required_quantity
            - requirement.available_quantity
            + requirement.other_reserved_quantity,
          0
        )
      )
      order by requirement.material_name
    ) as requirements
  from (
    select
      jop.material_id,
      pm.name as material_name,
      pm.sku,
      jop.required_quantity,
      coalesce(pi.quantity, 0) as available_quantity,
      coalesce((
        select sum(pr.quantity)
        from public.packaging_reservations pr
        where pr.material_id = jop.material_id
          and pr.job_order_id = jop.job_order_id
          and pr.released_at is null
          and pr.consumed_at is null
      ), 0) as order_reserved_quantity,
      coalesce((
        select sum(pr.quantity)
        from public.packaging_reservations pr
        where pr.material_id = jop.material_id
          and pr.job_order_id <> jop.job_order_id
          and pr.released_at is null
          and pr.consumed_at is null
      ), 0) as other_reserved_quantity
    from public.job_order_packaging jop
    join public.packaging_materials pm on pm.id = jop.material_id
    left join public.packaging_inventory pi on pi.material_id = jop.material_id
    where jop.job_order_id = jo.id
      and jop.mandatory
  ) requirement
) packaging_summary on true
left join lateral (
  select jsonb_agg(
    jsonb_build_object(
      'name', shift_totals.shift_name,
      'packedKg', shift_totals.packed_kg,
      'boxes', shift_totals.boxes_completed,
      'pallets', shift_totals.pallets_completed,
      'wasteKg', shift_totals.waste_kg,
      'sessionCount', shift_totals.session_count,
      'qcOperators', shift_totals.qc_operators
    )
    order by shift_totals.start_time, shift_totals.shift_name
  ) as shifts
  from (
    select
      s.name as shift_name,
      s.start_time,
      sum(ps.packed_kg) as packed_kg,
      sum(ps.boxes_completed) as boxes_completed,
      sum(ps.pallets_completed) as pallets_completed,
      sum(ps.waste_kg) as waste_kg,
      count(ps.id) as session_count,
      array_agg(distinct prof.full_name order by prof.full_name) as qc_operators
    from public.production_sessions ps
    join public.shifts s on s.id = ps.shift_id
    left join public.profiles prof on prof.id = ps.qc_user_id
    where ps.job_order_id = jo.id
    group by s.id, s.name, s.start_time
  ) shift_totals
) order_shift_summary on true
where jo.status not in ('COMPLETED', 'CANCELLED');

grant select on public.job_order_dashboard to authenticated;

create or replace view public.production_shift_trend
with (security_invoker = true) as
with dates as (
  select
    ((timezone(
      coalesce(
        (select value ->> 'value' from public.application_settings where key = 'timezone'),
        'Pacific/Auckland'
      ),
      now()
    ))::date - offset_days) as production_date
  from generate_series(0, 6) as offset_days
)
select
  dates.production_date,
  s.id as shift_id,
  s.name as shift_name,
  coalesce(sum(ps.packed_kg), 0)::numeric(14, 3) as packed_kg,
  coalesce(sum(ps.boxes_completed), 0)::bigint as boxes_completed,
  coalesce(sum(ps.pallets_completed), 0)::bigint as pallets_completed,
  coalesce(sum(ps.waste_kg), 0)::numeric(14, 3) as waste_kg,
  count(ps.id)::bigint as session_count
from dates
cross join public.shifts s
left join public.production_sessions ps
  on ps.production_date = dates.production_date
  and ps.shift_id = s.id
where s.active
group by dates.production_date, s.id, s.name
order by dates.production_date, s.start_time, s.id;

grant select on public.production_shift_trend to authenticated;
