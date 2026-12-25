create view public.dashboard_metrics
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
   where status in ('READY_FOR_PRODUCTION', 'IN_PROGRESS', 'QC_PENDING')) as active_orders,
  (select count(*) from public.qc_final_signoffs q
   cross join business_date bd
   where (timezone(bd.configured_timezone, q.signed_at))::date
     = (timezone(bd.configured_timezone, now()))::date) as completed_today,
  (select count(*) from public.job_orders where status = 'QC_PENDING') as qc_pending,
  coalesce(sum(ts.waste_kg), 0) as waste_today_kg,
  coalesce(sum(abs(ts.unexplained_variance_kg)), 0) as variance_today_kg
from today_sessions ts;

grant select on public.dashboard_metrics to authenticated;
