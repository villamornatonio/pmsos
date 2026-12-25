create or replace view public.operations_inventory_snapshot
with (security_invoker = true) as
select
  count(*) filter (where status <> 'EMPTY')::bigint as active_containers,
  count(*) filter (where status = 'EMPTY')::bigint as empty_containers,
  count(*) filter (where status = 'PARTIALLY_USED')::bigint as partial_containers,
  count(*) filter (where status = 'QUARANTINED')::bigint as quarantined_containers,
  coalesce(
    sum(current_weight_kg) filter (
      where status not in ('EMPTY', 'QUARANTINED')
    ),
    0
  )::numeric(14, 3) as available_weight_kg,
  coalesce(
    sum(current_weight_kg) filter (
      where status <> 'EMPTY'
    ),
    0
  )::numeric(14, 3) as physical_weight_kg
from public.inventory_containers;

grant select on public.operations_inventory_snapshot to authenticated;

create or replace view public.warehouse_bay_dashboard
with (security_invoker = true) as
select
  b.id,
  b.bay_number,
  b.name,
  coalesce(sum(c.current_weight_kg) filter (
    where c.current_weight_kg > 0 and c.status <> 'QUARANTINED'
  ), 0) as available_kg,
  count(c.id) filter (where c.status <> 'EMPTY') as container_count,
  case
    when b.capacity_kg is null or b.capacity_kg = 0 then 0
    else least(100, round(
      coalesce(sum(c.current_weight_kg) filter (
        where c.current_weight_kg > 0 and c.status <> 'QUARANTINED'
      ), 0) / b.capacity_kg * 100,
      1
    ))
  end as utilization,
  array_agg(distinct p.name) filter (
    where c.current_weight_kg > 0 and c.status <> 'QUARANTINED'
  ) as products,
  case
    when b.capacity_kg > 0 and
      coalesce(sum(c.current_weight_kg) filter (
        where c.current_weight_kg > 0 and c.status <> 'QUARANTINED'
      ), 0) / b.capacity_kg >= .8 then 'Near capacity'
    when coalesce(sum(c.current_weight_kg) filter (
      where c.current_weight_kg > 0 and c.status <> 'QUARANTINED'
    ), 0) = 0 then 'Low stock'
    else 'Operational'
  end as status,
  count(c.id) filter (where c.status = 'QUARANTINED') as quarantined_containers
from public.warehouse_bays b
left join public.inventory_containers c on c.bay_id = b.id
left join public.products p on p.id = c.product_id
where b.active
group by b.id;

grant select on public.warehouse_bay_dashboard to authenticated;

create or replace view public.dashboard_metrics
with (security_invoker = true) as
with business_date as (
  select
    coalesce(
      (select value ->> 'value' from public.application_settings where key = 'timezone'),
      'Pacific/Auckland'
    ) as configured_timezone
),
today_sessions as (
  select ps.*
  from public.production_sessions ps, business_date bd
  where ps.production_date = (timezone(bd.configured_timezone, now()))::date
)
select
  coalesce(sum(ts.packed_kg), 0) as packed_today_kg,
  coalesce(sum(ts.boxes_completed), 0) as boxes_today,
  coalesce(sum(ts.pallets_completed), 0) as pallets_today,
  (select count(*) from public.job_orders
   where status not in ('COMPLETED', 'CANCELLED')) as active_orders,
  (select count(*) from public.qc_final_signoffs q
   cross join business_date bd
   where (timezone(bd.configured_timezone, q.signed_at))::date
     = (timezone(bd.configured_timezone, now()))::date) as completed_today,
  (select count(*) from public.job_orders where status = 'QC_PENDING') as qc_pending,
  coalesce(sum(ts.waste_kg), 0) as waste_today_kg,
  coalesce(sum(abs(ts.unexplained_variance_kg)), 0) as variance_today_kg,
  (select available_weight_kg from public.operations_inventory_snapshot) as available_weight_kg,
  (select physical_weight_kg from public.operations_inventory_snapshot) as physical_weight_kg,
  (select active_containers from public.operations_inventory_snapshot) as active_containers,
  (select partial_containers from public.operations_inventory_snapshot) as partial_containers,
  (select empty_containers from public.operations_inventory_snapshot) as empty_containers,
  (select quarantined_containers from public.operations_inventory_snapshot) as quarantined_containers
from today_sessions ts;

grant select on public.dashboard_metrics to authenticated;
