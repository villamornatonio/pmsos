alter table public.inventory_repacking enable row level security;
alter table public.inventory_repacking_items enable row level security;
alter table public.job_order_materials enable row level security;
alter table public.job_order_packaging enable row level security;
alter table public.packaging_movements enable row level security;

create policy "staff reads inventory repacking" on public.inventory_repacking
  for select using (public.current_user_is_staff());
create policy "staff reads inventory repacking items" on public.inventory_repacking_items
  for select using (public.current_user_is_staff());
create policy "staff reads job materials" on public.job_order_materials
  for select using (public.current_user_is_staff());
create policy "staff reads job packaging" on public.job_order_packaging
  for select using (public.current_user_is_staff());
create policy "staff reads packaging movements" on public.packaging_movements
  for select using (public.current_user_is_staff());

create or replace function public.submit_shift_handover(
  p_session_id uuid,
  p_operation_key text,
  p_handover_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session public.production_sessions%rowtype;
  v_signoff_id uuid;
  v_required numeric;
  v_packed numeric;
begin
  if not public.current_user_has_role('QC') and not public.current_user_has_role('ADMIN') then
    raise exception 'QC or administrator role required';
  end if;
  select * into v_session
  from public.production_sessions
  where id = p_session_id
  for update;
  if not found or v_session.status <> 'OPEN' then
    raise exception 'Production session is not open';
  end if;
  if v_session.qc_user_id <> auth.uid() and not public.current_user_has_role('ADMIN') then
    raise exception 'QC operator does not own this session';
  end if;
  if exists (
    select 1 from public.production_variances
    where production_session_id = p_session_id
      and approval_status = 'PENDING'
      and abs(unexplained_variance_kg) > tolerance_kg
      and nullif(trim(coalesce(explanation, '')), '') is null
  ) then
    raise exception 'Variance explanation is required above tolerance';
  end if;

  insert into public.qc_shift_signoffs(
    production_session_id, packed_kg, boxes_completed, pallets_completed,
    handover_notes, signed_by
  ) values (
    p_session_id, v_session.packed_kg, v_session.boxes_completed,
    v_session.pallets_completed, p_handover_notes, auth.uid()
  ) returning id into v_signoff_id;

  update public.production_sessions
  set status = 'HANDOVER_SUBMITTED',
      ended_at = coalesce(ended_at, now()),
      version = version + 1
  where id = p_session_id;

  select jo.required_kg, coalesce(sum(ps.packed_kg), 0)
  into v_required, v_packed
  from public.job_orders jo
  left join public.production_sessions ps on ps.job_order_id = jo.id
  where jo.id = v_session.job_order_id
  group by jo.required_kg;

  update public.job_orders
  set status = case when v_packed >= v_required then 'QC_PENDING' else 'IN_PROGRESS' end
  where id = v_session.job_order_id;

  insert into public.audit_logs(
    entity_type, entity_id, action, user_id, after_data, operation_key
  ) values (
    'qc_shift_signoff', v_signoff_id, 'SIGN', auth.uid(),
    jsonb_build_object(
      'session_id', p_session_id,
      'packed_kg', v_session.packed_kg,
      'order_status', case when v_packed >= v_required then 'QC_PENDING' else 'IN_PROGRESS' end
    ),
    p_operation_key
  );
  return v_signoff_id;
end;
$$;

create or replace function public.export_operational_report(
  p_report text,
  p_from date default null,
  p_to date default null,
  p_search text default null
)
returns table(row_data jsonb)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_search text := lower(coalesce(trim(p_search), ''));
begin
  if not public.current_user_is_staff() then
    raise exception 'Staff role required';
  end if;

  if p_report = 'stock-by-product' then
    return query
      select jsonb_build_object(
        'Product', p.name,
        'Available kg', round(coalesce(sum(c.current_weight_kg), 0), 3),
        'Reserved kg', round(coalesce(sum(c.current_weight_kg) filter (where c.status = 'RESERVED'), 0), 3),
        'Containers', count(c.id)
      )
      from public.products p
      left join public.inventory_containers c on c.product_id = p.id
      where v_search = '' or lower(p.name) like '%' || v_search || '%'
      group by p.id, p.name
      order by p.name;
  elsif p_report = 'stock-by-bay' then
    return query
      select jsonb_build_object(
        'Bay', b.bay_number,
        'Location', b.name,
        'Available kg', round(coalesce(sum(c.current_weight_kg), 0), 3),
        'Containers', count(c.id)
      )
      from public.warehouse_bays b
      left join public.inventory_containers c on c.bay_id = b.id
      where v_search = '' or lower(coalesce(b.name, '') || ' ' || b.bay_number) like '%' || v_search || '%'
      group by b.id
      order by b.bay_number;
  elsif p_report in ('stock-by-container', 'empty-containers') then
    return query
      select jsonb_build_object(
        'Container', c.container_id,
        'Product', p.name,
        'Batch', b.batch_number,
        'Bay', coalesce(w.name, 'Unassigned'),
        'Original kg', c.original_weight_kg,
        'Remaining kg', c.current_weight_kg,
        'Status', c.status
      )
      from public.inventory_containers c
      join public.products p on p.id = c.product_id
      join public.processing_batches b on b.id = c.batch_id
      left join public.warehouse_bays w on w.id = c.bay_id
      where (p_report <> 'empty-containers' or c.status = 'EMPTY')
        and (p_from is null or c.received_at::date >= p_from)
        and (p_to is null or c.received_at::date <= p_to)
        and (v_search = '' or lower(c.container_id || ' ' || p.name || ' ' || b.batch_number) like '%' || v_search || '%')
      order by c.received_at desc;
  elsif p_report = 'batch-traceability' then
    return query
      select jsonb_build_object(
        'Batch', pb.batch_number,
        'Product', p.name,
        'Processed', pb.processed_at,
        'Containers', count(ic.id),
        'Original kg', round(coalesce(sum(ic.original_weight_kg), 0), 3),
        'Remaining kg', round(coalesce(sum(ic.current_weight_kg), 0), 3)
      )
      from public.processing_batches pb
      join public.products p on p.id = pb.product_id
      left join public.inventory_containers ic on ic.batch_id = pb.id
      where (p_from is null or pb.processed_at::date >= p_from)
        and (p_to is null or pb.processed_at::date <= p_to)
        and (v_search = '' or lower(pb.batch_number || ' ' || p.name) like '%' || v_search || '%')
      group by pb.id, p.name
      order by pb.processed_at desc;
  elsif p_report in ('inventory-movements', 'stock-adjustments', 'stock-discrepancies') then
    return query
      select jsonb_build_object(
        'Date', im.created_at,
        'Container', ic.container_id,
        'Product', p.name,
        'Batch', pb.batch_number,
        'Movement', im.movement_type,
        'Quantity kg', im.quantity_kg,
        'Source Bay', sb.name,
        'Destination Bay', db.name,
        'Job Order', jo.order_number,
        'User', prof.full_name,
        'Reason', im.reason
      )
      from public.inventory_movements im
      join public.inventory_containers ic on ic.id = im.container_id
      join public.products p on p.id = im.product_id
      join public.processing_batches pb on pb.id = im.batch_id
      left join public.warehouse_bays sb on sb.id = im.source_bay_id
      left join public.warehouse_bays db on db.id = im.destination_bay_id
      left join public.job_orders jo on jo.id = im.related_job_order_id
      join public.profiles prof on prof.id = im.user_id
      where (p_report = 'inventory-movements' or
        (p_report = 'stock-adjustments' and im.movement_type = 'STOCK_ADJUSTMENT') or
        (p_report = 'stock-discrepancies' and im.movement_type in ('STOCK_ADJUSTMENT', 'STOCK_WRITTEN_OFF')))
        and (p_from is null or im.created_at::date >= p_from)
        and (p_to is null or im.created_at::date <= p_to)
        and (v_search = '' or lower(ic.container_id || ' ' || p.name || ' ' || pb.batch_number) like '%' || v_search || '%')
      order by im.created_at desc;
  elsif p_report = 'repacking-history' then
    return query
      select jsonb_build_object(
        'Repacked At', ir.created_at,
        'Source Container', sc.container_id,
        'Product', p.name,
        'Batch', pb.batch_number,
        'Destination', b.name,
        'Total kg', ir.total_weight_kg,
        'New Containers', count(iri.id),
        'User', prof.full_name
      )
      from public.inventory_repacking ir
      join public.inventory_containers sc on sc.id = ir.source_container_id
      join public.products p on p.id = sc.product_id
      join public.processing_batches pb on pb.id = sc.batch_id
      join public.warehouse_bays b on b.id = ir.destination_bay_id
      join public.profiles prof on prof.id = ir.user_id
      left join public.inventory_repacking_items iri on iri.repacking_id = ir.id
      where (p_from is null or ir.created_at::date >= p_from)
        and (p_to is null or ir.created_at::date <= p_to)
        and (v_search = '' or lower(sc.container_id || ' ' || p.name || ' ' || pb.batch_number) like '%' || v_search || '%')
      group by ir.id, sc.container_id, p.name, pb.batch_number, b.name, prof.full_name
      order by ir.created_at desc;
  elsif p_report in ('production-daily', 'production-by-shift', 'production-by-qc') then
    return query
      select jsonb_build_object(
        'Date', ps.production_date,
        'Shift', s.name,
        'QC', prof.full_name,
        'Job Order', jo.order_number,
        'Product', p.name,
        'Packed kg', ps.packed_kg,
        'Boxes', ps.boxes_completed,
        'Pallets', ps.pallets_completed,
        'Waste kg', ps.waste_kg,
        'Variance kg', ps.unexplained_variance_kg,
        'Status', ps.status
      )
      from public.production_sessions ps
      join public.shifts s on s.id = ps.shift_id
      join public.profiles prof on prof.id = ps.qc_user_id
      join public.job_orders jo on jo.id = ps.job_order_id
      join public.products p on p.id = jo.product_id
      where (p_from is null or ps.production_date >= p_from)
        and (p_to is null or ps.production_date <= p_to)
        and (v_search = '' or lower(s.name || ' ' || prof.full_name || ' ' || jo.order_number || ' ' || p.name) like '%' || v_search || '%')
      order by ps.production_date desc, ps.started_at desc;
  elsif p_report in ('production-by-job', 'outstanding-orders', 'completed-orders') then
    return query
      select jsonb_build_object(
        'Job Order', jo.order_number,
        'Product', p.name,
        'Required kg', jo.required_kg,
        'Packed kg', round(coalesce(sum(ps.packed_kg), 0), 3),
        'Remaining kg', greatest(jo.required_kg - coalesce(sum(ps.packed_kg), 0), 0),
        'Progress %', least(100, round(coalesce(sum(ps.packed_kg), 0) / jo.required_kg * 100, 1)),
        'Boxes', coalesce(sum(ps.boxes_completed), 0),
        'Pallets', coalesce(sum(ps.pallets_completed), 0),
        'Status', jo.status,
        'Due', jo.due_at
      )
      from public.job_orders jo
      join public.products p on p.id = jo.product_id
      left join public.production_sessions ps on ps.job_order_id = jo.id
      where ((p_report = 'production-by-job') or
        (p_report = 'outstanding-orders' and jo.status not in ('COMPLETED', 'CANCELLED')) or
        (p_report = 'completed-orders' and jo.status = 'COMPLETED'))
        and (p_from is null or jo.created_at::date >= p_from)
        and (p_to is null or jo.created_at::date <= p_to)
        and (v_search = '' or lower(jo.order_number || ' ' || p.name) like '%' || v_search || '%')
      group by jo.id, p.name
      order by jo.due_at;
  elsif p_report = 'shift-handovers' then
    return query
      select jsonb_build_object(
        'Signed At', q.signed_at,
        'Session', ps.session_number,
        'Job Order', jo.order_number,
        'Shift', s.name,
        'Packed kg', q.packed_kg,
        'Boxes', q.boxes_completed,
        'Pallets', q.pallets_completed,
        'QC', prof.full_name,
        'Notes', q.handover_notes
      )
      from public.qc_shift_signoffs q
      join public.production_sessions ps on ps.id = q.production_session_id
      join public.job_orders jo on jo.id = ps.job_order_id
      join public.shifts s on s.id = ps.shift_id
      join public.profiles prof on prof.id = q.signed_by
      where (p_from is null or q.signed_at::date >= p_from)
        and (p_to is null or q.signed_at::date <= p_to)
        and (v_search = '' or lower(ps.session_number || ' ' || jo.order_number || ' ' || prof.full_name) like '%' || v_search || '%')
      order by q.signed_at desc;
  elsif p_report = 'final-qc-signoffs' then
    return query
      select jsonb_build_object(
        'Signed At', q.signed_at,
        'Job Order', jo.order_number,
        'Packed kg', q.packed_kg,
        'Boxes', q.boxes_completed,
        'Pallets', q.pallets_completed,
        'Result', q.inspection_result,
        'Remaining Accounted', q.remaining_inventory_accounted,
        'QC', prof.full_name,
        'Notes', q.notes
      )
      from public.qc_final_signoffs q
      join public.job_orders jo on jo.id = q.job_order_id
      join public.profiles prof on prof.id = q.signed_by
      where (p_from is null or q.signed_at::date >= p_from)
        and (p_to is null or q.signed_at::date <= p_to)
        and (v_search = '' or lower(jo.order_number || ' ' || prof.full_name || ' ' || q.inspection_result) like '%' || v_search || '%')
      order by q.signed_at desc;
  elsif p_report in ('waste-report', 'variance-report') then
    return query
      select jsonb_build_object(
        'Date', pw.created_at,
        'Job Order', jo.order_number,
        'Shift', s.name,
        'Product', p.name,
        'Container', ic.container_id,
        'Category', wc.name,
        'Waste kg', pw.weight_kg,
        'QC', prof.full_name,
        'Explanation', pw.explanation
      )
      from public.production_waste pw
      join public.production_sessions ps on ps.id = pw.production_session_id
      join public.job_orders jo on jo.id = ps.job_order_id
      join public.shifts s on s.id = ps.shift_id
      join public.products p on p.id = jo.product_id
      join public.inventory_containers ic on ic.id = pw.container_id
      join public.waste_categories wc on wc.id = pw.category_id
      join public.profiles prof on prof.id = pw.recorded_by
      where p_report = 'waste-report'
        and (p_from is null or pw.created_at::date >= p_from)
        and (p_to is null or pw.created_at::date <= p_to)
        and (v_search = '' or lower(jo.order_number || ' ' || p.name || ' ' || wc.name || ' ' || prof.full_name) like '%' || v_search || '%')
      order by pw.created_at desc;

    if p_report = 'variance-report' then
      return query
        select jsonb_build_object(
          'Date', pv.created_at,
          'Job Order', jo.order_number,
          'Product', p.name,
          'Container', ic.container_id,
          'Starting kg', pv.starting_weight_kg,
          'Packed kg', pv.packed_weight_kg,
          'Remaining kg', pv.remaining_weight_kg,
          'Waste kg', pv.waste_weight_kg,
          'Variance kg', pv.unexplained_variance_kg,
          'Tolerance kg', pv.tolerance_kg,
          'Status', pv.approval_status,
          'Explanation', pv.explanation
        )
        from public.production_variances pv
        join public.production_sessions ps on ps.id = pv.production_session_id
        join public.job_orders jo on jo.id = ps.job_order_id
        join public.products p on p.id = jo.product_id
        left join public.inventory_containers ic on ic.id = pv.container_id
        where (p_from is null or pv.created_at::date >= p_from)
          and (p_to is null or pv.created_at::date <= p_to)
          and (v_search = '' or lower(jo.order_number || ' ' || p.name || ' ' || coalesce(ic.container_id, '')) like '%' || v_search || '%')
        order by pv.created_at desc;
    end if;
  elsif p_report = 'variance-approvals' then
    return query
      select jsonb_build_object(
        'Reviewed At', qa.reviewed_at,
        'Job Order', jo.order_number,
        'Variance kg', pv.unexplained_variance_kg,
        'Decision', qa.decision,
        'Reviewer', prof.full_name,
        'Notes', qa.notes
      )
      from public.qc_variance_approvals qa
      join public.production_variances pv on pv.id = qa.variance_id
      join public.production_sessions ps on ps.id = pv.production_session_id
      join public.job_orders jo on jo.id = ps.job_order_id
      join public.profiles prof on prof.id = qa.reviewed_by
      where (p_from is null or qa.reviewed_at::date >= p_from)
        and (p_to is null or qa.reviewed_at::date <= p_to)
        and (v_search = '' or lower(jo.order_number || ' ' || prof.full_name || ' ' || qa.decision) like '%' || v_search || '%')
      order by qa.reviewed_at desc;
  elsif p_report in ('packaging-stock', 'low-stock-packaging') then
    return query
      select jsonb_build_object(
        'SKU', pm.sku,
        'Material', pm.name,
        'Available', coalesce(pi.quantity, 0),
        'Minimum', pm.minimum_stock,
        'Reserved', coalesce((
          select sum(pr.quantity)
          from public.packaging_reservations pr
          where pr.material_id = pm.id and pr.consumed_at is null and pr.released_at is null
        ), 0),
        'Status', case
          when coalesce(pi.quantity, 0) < pm.minimum_stock then 'Low Stock'
          else 'Healthy'
        end
      )
      from public.packaging_materials pm
      left join public.packaging_inventory pi on pi.material_id = pm.id
      where (p_report <> 'low-stock-packaging' or coalesce(pi.quantity, 0) < pm.minimum_stock)
        and (v_search = '' or lower(pm.sku || ' ' || pm.name) like '%' || v_search || '%')
      order by pm.name;
  elsif p_report in ('packaging-movements', 'packaging-received', 'packaging-consumption') then
    return query
      select jsonb_build_object(
        'Date', pm.created_at,
        'SKU', m.sku,
        'Material', m.name,
        'Movement', pm.movement_type,
        'Quantity', pm.quantity,
        'Job Order', jo.order_number,
        'User', prof.full_name,
        'Notes', pm.notes
      )
      from public.packaging_movements pm
      join public.packaging_materials m on m.id = pm.material_id
      left join public.job_orders jo on jo.id = pm.related_job_order_id
      join public.profiles prof on prof.id = pm.user_id
      where ((p_report = 'packaging-movements') or
        (p_report = 'packaging-received' and pm.movement_type = 'RECEIVED') or
        (p_report = 'packaging-consumption' and pm.movement_type = 'CONSUMED'))
        and (p_from is null or pm.created_at::date >= p_from)
        and (p_to is null or pm.created_at::date <= p_to)
        and (v_search = '' or lower(m.sku || ' ' || m.name || ' ' || coalesce(jo.order_number, '')) like '%' || v_search || '%')
      order by pm.created_at desc;
  else
    raise exception 'Unknown report %', p_report;
  end if;
end;
$$;

grant execute on function public.submit_shift_handover(uuid, text, text) to authenticated;
grant execute on function public.export_operational_report(text, date, date, text) to authenticated;

create or replace view public.job_order_dashboard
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
         sum(ps.pallets_completed) pallets_completed
  from public.production_sessions ps
  where ps.job_order_id = jo.id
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
