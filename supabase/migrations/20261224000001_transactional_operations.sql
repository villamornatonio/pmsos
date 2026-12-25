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
  v_used numeric;
  v_remaining numeric;
  v_session public.production_sessions%rowtype;
begin
  if not public.current_user_has_role('QC') and not public.current_user_has_role('ADMIN') then
    raise exception 'QC or administrator role required';
  end if;

  if p_packed_kg <= 0 or p_boxes < 0 or p_pallets < 0 then
    raise exception 'Invalid production quantities';
  end if;

  select * into v_session
  from public.production_sessions
  where id = p_session_id
    and job_order_id = p_job_order_id
  for update;

  if not found or v_session.status <> 'OPEN' then
    raise exception 'Production session is not open';
  end if;

  if v_session.qc_user_id <> auth.uid() and not public.current_user_has_role('ADMIN') then
    raise exception 'QC operator does not own this session';
  end if;

  if p_usages is null or jsonb_typeof(p_usages) <> 'array' or jsonb_array_length(p_usages) = 0 then
    raise exception 'At least one inventory container is required';
  end if;

  if exists (
    select 1 from public.production_records where operation_key = p_operation_key
  ) then
    raise exception 'Operation has already been processed';
  end if;

  insert into public.production_records(
    production_session_id, packed_kg, boxes_completed, pallets_completed,
    recorded_by, operation_key, notes
  ) values (
    p_session_id, p_packed_kg, p_boxes, p_pallets,
    auth.uid(), p_operation_key, p_notes
  ) returning id into v_record_id;

  for v_usage in select * from jsonb_array_elements(p_usages)
  loop
    v_used := (v_usage ->> 'used_kg')::numeric;
    if v_used <= 0 then
      raise exception 'Container consumption must be greater than zero';
    end if;

    select * into v_container
    from public.inventory_containers
    where id = (v_usage ->> 'container_id')::uuid
    for update;

    if not found then
      raise exception 'Inventory container not found';
    end if;

    if v_container.current_weight_kg < v_used then
      raise exception 'Insufficient stock in container %', v_container.container_id;
    end if;

    v_remaining := v_container.current_weight_kg - v_used;

    update public.inventory_containers
    set current_weight_kg = v_remaining,
        status = case when v_remaining = 0 then 'EMPTY' else 'PARTIALLY_USED' end,
        version = version + 1
    where id = v_container.id;

    insert into public.production_container_usages(
      production_record_id, container_id, starting_weight_kg,
      consumed_weight_kg, remaining_weight_kg
    ) values (
      v_record_id, v_container.id, v_container.current_weight_kg,
      v_used, v_remaining
    );

    insert into public.inventory_movements(
      container_id, product_id, batch_id, movement_type, quantity_kg,
      source_bay_id, related_job_order_id, related_production_session_id,
      user_id, operation_key,
      reason
    ) values (
      v_container.id, v_container.product_id, v_container.batch_id,
      'PRODUCTION_CONSUMPTION', v_used, v_container.bay_id,
      p_job_order_id, p_session_id, auth.uid(),
      p_operation_key || ':' || v_container.id::text,
      'Production record ' || v_record_id::text
    );
  end loop;

  if (select coalesce(sum((value ->> 'used_kg')::numeric), 0)
      from jsonb_array_elements(p_usages)) <> p_packed_kg then
    raise exception 'Packed kilograms must equal total container consumption';
  end if;

  update public.production_sessions
  set packed_kg = packed_kg + p_packed_kg,
      boxes_completed = boxes_completed + p_boxes,
      pallets_completed = pallets_completed + p_pallets,
      remaining_weight_kg = greatest(required_for_order.remaining_kg - p_packed_kg, 0),
      version = version + 1
  from (
    select greatest(jo.required_kg - coalesce(sum(pr.packed_kg), 0), 0) remaining_kg
    from public.job_orders jo
    left join public.production_sessions prs on prs.job_order_id = jo.id
    left join public.production_records pr on pr.production_session_id = prs.id
    where jo.id = p_job_order_id
    group by jo.required_kg
  ) required_for_order
  where public.production_sessions.id = p_session_id;

  update public.job_orders set status = 'IN_PROGRESS' where id = p_job_order_id
    and status in ('READY_FOR_PRODUCTION', 'IN_PROGRESS');

  insert into public.audit_logs(entity_type, entity_id, action, user_id, after_data, operation_key)
  values (
    'production_record', v_record_id, 'CREATE', auth.uid(),
    jsonb_build_object('packed_kg', p_packed_kg, 'boxes', p_boxes, 'pallets', p_pallets),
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
  v_new_container_id uuid;
  v_box_type_id uuid;
begin
  if not public.current_user_has_role('QC')
    and not public.current_user_has_role('WAREHOUSE')
    and not public.current_user_has_role('ADMIN') then
    raise exception 'QC, warehouse or administrator role required';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'At least one destination container is required';
  end if;

  if exists (select 1 from public.inventory_repacking
             where id::text = p_operation_key) then
    raise exception 'Operation has already been processed';
  end if;

  select * into v_source
  from public.inventory_containers
  where id = p_source_container_id
  for update;

  if not found then
    raise exception 'Source inventory container not found';
  end if;

  select coalesce(sum((item ->> 'weight_kg')::numeric), 0) into v_total
  from jsonb_array_elements(p_items) item;

  if v_total <> v_source.current_weight_kg then
    raise exception 'Repacking must account for the source container exact remaining weight';
  end if;

  select id into strict v_box_type_id
  from public.container_types
  where code = 'BOX';

  insert into public.inventory_repacking(
    source_container_id, total_weight_kg, destination_bay_id, user_id, notes
  ) values (
    p_source_container_id, v_total, p_destination_bay_id, auth.uid(), p_notes
  ) returning id into v_repacking_id;

  update public.inventory_containers
  set current_weight_kg = 0, status = 'EMPTY', version = version + 1
  where id = p_source_container_id;

  insert into public.inventory_movements(
    container_id, product_id, batch_id, movement_type, quantity_kg,
    source_bay_id, destination_bay_id, user_id, operation_key,
    reason
  ) values (
    p_source_container_id, v_source.product_id, v_source.batch_id,
    'STOCK_REPACKED', v_total, v_source.bay_id, p_destination_bay_id,
    auth.uid(), p_operation_key || ':source', v_repacking_id::text
  );

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    insert into public.inventory_containers(
      container_id, product_id, batch_id, original_container_id,
      container_type_id, original_weight_kg, current_weight_kg,
      bay_id, received_by, status
    ) values (
      v_item ->> 'container_id', v_source.product_id, v_source.batch_id,
      p_source_container_id, v_box_type_id,
      (v_item ->> 'weight_kg')::numeric,
      (v_item ->> 'weight_kg')::numeric,
      p_destination_bay_id, auth.uid(), 'AVAILABLE'
    ) returning id into v_new_container_id;

    insert into public.inventory_repacking_items(
      repacking_id, container_id, weight_kg
    ) values (
      v_repacking_id, v_new_container_id, (v_item ->> 'weight_kg')::numeric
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
  v_tolerance numeric;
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

  select coalesce((value ->> 'value')::numeric, 0.5) into v_tolerance
  from public.application_settings
  where key = 'variance_tolerance_kg';

  if abs(v_session.unexplained_variance_kg) > v_tolerance
    and coalesce(trim(v_session.notes), '') = '' then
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
  set status = 'HANDOVER_SUBMITTED', ended_at = coalesce(ended_at, now()), version = version + 1
  where id = p_session_id;

  insert into public.audit_logs(
    entity_type, entity_id, action, user_id, after_data, operation_key
  ) values (
    'qc_shift_signoff', v_signoff_id, 'SIGN', auth.uid(),
    to_jsonb(v_session), p_operation_key
  );

  return v_signoff_id;
end;
$$;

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
  v_totals record;
  v_signoff_id uuid;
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

  select coalesce(sum(ps.packed_kg), 0) packed_kg,
         coalesce(sum(ps.boxes_completed), 0) boxes_completed,
         coalesce(sum(ps.pallets_completed), 0) pallets_completed
  into v_totals
  from public.production_sessions ps
  where ps.job_order_id = p_job_order_id
    and ps.status in ('HANDOVER_SUBMITTED', 'CLOSED');

  if v_totals.packed_kg < v_job.required_kg then
    raise exception 'Required production kilograms have not been completed';
  end if;

  if not p_remaining_inventory_accounted then
    raise exception 'Remaining inventory must be accounted for';
  end if;

  if exists (
    select 1
    from public.production_variances pv
    join public.production_sessions ps on ps.id = pv.production_session_id
    where ps.job_order_id = p_job_order_id
      and pv.approval_status = 'PENDING'
      and abs(pv.unexplained_variance_kg) > pv.tolerance_kg
  ) then
    raise exception 'Weight variance reviews must be resolved';
  end if;

  insert into public.qc_final_signoffs(
    job_order_id, inspection_result, packed_kg, boxes_completed,
    pallets_completed, remaining_inventory_accounted, notes, signed_by
  ) values (
    p_job_order_id, p_inspection_result, v_totals.packed_kg,
    v_totals.boxes_completed, v_totals.pallets_completed,
    p_remaining_inventory_accounted, p_notes, auth.uid()
  ) returning id into v_signoff_id;

  update public.job_orders set status = 'COMPLETED' where id = p_job_order_id;

  update public.production_sessions
  set status = 'CLOSED', version = version + 1
  where job_order_id = p_job_order_id and status = 'HANDOVER_SUBMITTED';

  insert into public.audit_logs(
    entity_type, entity_id, action, user_id, after_data, operation_key
  ) values (
    'job_order', p_job_order_id, 'FINAL_QC_COMPLETE', auth.uid(),
    jsonb_build_object('inspection', p_inspection_result, 'packed_kg', v_totals.packed_kg),
    p_operation_key
  );

  return v_signoff_id;
end;
$$;

grant execute on function public.record_production_consumption(uuid, uuid, text, numeric, integer, integer, jsonb, text) to authenticated;
grant execute on function public.repack_inventory_container(uuid, uuid, text, jsonb, text) to authenticated;
grant execute on function public.submit_shift_handover(uuid, text, text) to authenticated;
grant execute on function public.complete_job_order_after_qc(uuid, text, boolean, text, text) to authenticated;

revoke all on public.inventory_containers from anon, authenticated;
grant select on public.inventory_containers to authenticated;
revoke all on public.inventory_movements from anon, authenticated;
grant select on public.inventory_movements to authenticated;
revoke all on public.production_records from anon, authenticated;
grant select on public.production_records to authenticated;
