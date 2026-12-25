create or replace view public.final_qc_eligibility
with (security_invoker = true) as
select
  jo.id as job_order_id,
  jo.order_number,
  p.name as product_name,
  jo.required_kg,
  totals.packed_kg,
  totals.boxes_completed,
  totals.pallets_completed,
  totals.open_sessions,
  totals.handover_sessions,
  totals.unresolved_variances,
  (
    jo.status = 'QC_PENDING'
    and totals.open_sessions = 0
    and totals.packed_kg >= jo.required_kg
    and totals.unresolved_variances = 0
  ) as eligible,
  case
    when jo.status <> 'QC_PENDING' then 'Order is not awaiting final QC'
    when totals.open_sessions > 0 then 'Shift handover is required'
    when totals.packed_kg < jo.required_kg then 'Required production has not been completed'
    when totals.unresolved_variances > 0 then 'Weight variance review is required'
    else 'Ready for final QC'
  end as blocking_reason
from public.job_orders jo
join public.products p on p.id = jo.product_id
join lateral (
  select
    coalesce(sum(ps.packed_kg), 0)::numeric(14, 3) as packed_kg,
    coalesce(sum(ps.boxes_completed), 0)::bigint as boxes_completed,
    coalesce(sum(ps.pallets_completed), 0)::bigint as pallets_completed,
    count(*) filter (where ps.status = 'OPEN')::bigint as open_sessions,
    count(*) filter (where ps.status in ('HANDOVER_SUBMITTED', 'CLOSED'))::bigint as handover_sessions,
    coalesce((
      select count(*)
      from public.production_variances pv
      join public.production_sessions variance_session
        on variance_session.id = pv.production_session_id
      where variance_session.job_order_id = jo.id
        and pv.approval_status = 'PENDING'
        and abs(pv.unexplained_variance_kg) > pv.tolerance_kg
    ), 0)::bigint as unresolved_variances
  from public.production_sessions ps
  where ps.job_order_id = jo.id
) totals on true
where jo.status not in ('COMPLETED', 'CANCELLED');

grant select on public.final_qc_eligibility to authenticated;

create or replace function public.complete_job_order_after_qc(
  p_job_order_id uuid,
  p_inspection_result text,
  p_remaining_inventory_accounted boolean,
  p_notes text,
  p_operation_key text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_job public.job_orders%rowtype;
  v_eligibility public.final_qc_eligibility%rowtype;
  v_signoff_id uuid;
  v_reservation record;
  v_container public.inventory_containers%rowtype;
  v_packaging public.packaging_reservations%rowtype;
begin
  if not public.current_user_has_role('QC') and not public.current_user_has_role('ADMIN') then
    raise exception 'QC or administrator role required';
  end if;
  select * into v_job
  from public.job_orders
  where id = p_job_order_id
  for update;
  if not found or v_job.status in ('COMPLETED', 'CANCELLED') then
    raise exception 'Job order is not open for final QC';
  end if;
  select * into v_eligibility
  from public.final_qc_eligibility
  where job_order_id = p_job_order_id;
  if not v_eligibility.eligible then
    raise exception 'Final QC blocked: %', v_eligibility.blocking_reason;
  end if;
  if not p_remaining_inventory_accounted then
    raise exception 'Remaining inventory must be accounted for';
  end if;

  for v_reservation in
    select * from public.inventory_reservations
    where job_order_id = p_job_order_id
      and released_at is null and consumed_at is null
    for update
  loop
    select * into v_container from public.inventory_containers
    where id = v_reservation.container_id for update;
    update public.inventory_reservations set released_at = now()
    where id = v_reservation.id;
    if not exists (
      select 1 from public.inventory_reservations
      where container_id = v_container.id
        and id <> v_reservation.id
        and released_at is null and consumed_at is null
    ) then
      update public.inventory_containers
      set status = case
        when current_weight_kg = 0 then 'EMPTY'
        when current_weight_kg < original_weight_kg then 'PARTIALLY_USED'
        else 'AVAILABLE'
      end,
      version = version + 1
      where id = v_container.id;
    end if;
  end loop;

  for v_packaging in
    select * from public.packaging_reservations
    where job_order_id = p_job_order_id
      and released_at is null and consumed_at is null
    for update
  loop
    update public.packaging_inventory
    set quantity = quantity - v_packaging.quantity,
        version = version + 1,
        updated_at = now()
    where material_id = v_packaging.material_id
      and quantity >= v_packaging.quantity;
    if not found then
      raise exception 'Reserved packaging is no longer available';
    end if;
    update public.packaging_reservations set consumed_at = now()
    where id = v_packaging.id;
    insert into public.packaging_movements(
      material_id, movement_type, quantity, related_job_order_id,
      user_id, operation_key, notes
    ) values (
      v_packaging.material_id, 'CONSUMED', v_packaging.quantity,
      p_job_order_id, auth.uid(),
      p_operation_key || ':packaging:' || v_packaging.id::text,
      'Packaging consumed by final QC sign-off'
    );
  end loop;

  insert into public.qc_final_signoffs(
    job_order_id, inspection_result, packed_kg, boxes_completed,
    pallets_completed, remaining_inventory_accounted, notes, signed_by
  ) values (
    p_job_order_id, p_inspection_result, v_eligibility.packed_kg,
    v_eligibility.boxes_completed, v_eligibility.pallets_completed,
    p_remaining_inventory_accounted, p_notes, auth.uid()
  ) returning id into v_signoff_id;

  update public.job_orders set status = 'COMPLETED', updated_at = now()
  where id = p_job_order_id;
  update public.production_sessions
  set status = 'CLOSED', version = version + 1
  where job_order_id = p_job_order_id and status = 'HANDOVER_SUBMITTED';
  insert into public.audit_logs(
    entity_type, entity_id, action, user_id, after_data, operation_key
  ) values (
    'job_order', p_job_order_id, 'FINAL_QC_COMPLETE', auth.uid(),
    jsonb_build_object(
      'inspection', p_inspection_result,
      'packed_kg', v_eligibility.packed_kg,
      'inventory_accounted', p_remaining_inventory_accounted
    ),
    p_operation_key
  );
  return v_signoff_id;
end;
$$;

grant execute on function public.complete_job_order_after_qc(uuid, text, boolean, text, text) to authenticated;
