alter table public.production_sessions
  add column if not exists session_number text;

update public.production_sessions
set session_number = 'PS-' || upper(substr(replace(id::text, '-', ''), 1, 8))
where session_number is null;

alter table public.production_sessions
  alter column session_number set not null;

create unique index if not exists production_sessions_session_number_idx
  on public.production_sessions(session_number);

create or replace function public.execute_operational_action(
  p_section text,
  p_action text,
  p_payload jsonb,
  p_operation_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_user_id uuid := auth.uid();
  v_product public.products%rowtype;
  v_bay public.warehouse_bays%rowtype;
  v_container public.inventory_containers%rowtype;
  v_job public.job_orders%rowtype;
  v_material public.packaging_materials%rowtype;
  v_batch_id uuid;
  v_session public.production_sessions%rowtype;
  v_shift_id uuid;
  v_reserved numeric;
  v_quantity numeric;
  v_record_id uuid;
  v_item jsonb;
  v_items jsonb := coalesce(p_payload -> 'box_weights', '[]'::jsonb);
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;
  if p_operation_key is null or trim(p_operation_key) = '' then
    raise exception 'Operation key is required';
  end if;

  if p_section = 'inventory' and p_action = 'receive' then
    if not current_user_has_role('WAREHOUSE') and not current_user_has_role('ADMIN') then
      raise exception 'Warehouse or administrator role required';
    end if;

    select * into v_product
    from products
    where lower(name) = lower(p_payload ->> 'product') and active;
    if not found then raise exception 'Product was not found'; end if;

    select * into v_bay
    from warehouse_bays
    where (lower(name) = lower(p_payload ->> 'bay') or bay_number = p_payload ->> 'bay') and active;
    if not found then raise exception 'Warehouse bay was not found'; end if;

    v_quantity := (p_payload ->> 'weight')::numeric;
    if v_quantity <= 0 then raise exception 'Weight must be greater than zero'; end if;

    insert into processing_batches(batch_number, product_id, processed_at, notes)
    values (
      'LOT-' || upper(substr(replace(p_operation_key, '-', ''), 1, 8)),
      v_product.id, now(), 'Received from operations UI'
    ) returning id into v_batch_id;

    select id into v_id from container_types
    where active and (lower(name) = lower(coalesce(p_payload ->> 'container_type', 'Bin'))
      or lower(code) = lower(coalesce(p_payload ->> 'container_type', 'Bin')));
    if v_id is null then raise exception 'Container type was not found'; end if;

    insert into inventory_containers(
      container_id, product_id, batch_id, container_type_id,
      original_weight_kg, current_weight_kg, bay_id, received_by, status
    ) values (
      p_payload ->> 'container', v_product.id, v_batch_id, v_id,
      v_quantity, v_quantity, v_bay.id, v_user_id, 'AVAILABLE'
    ) returning id into v_id;

    insert into inventory_movements(
      container_id, product_id, batch_id, movement_type, quantity_kg,
      destination_bay_id, user_id, operation_key, reason
    ) values (
      v_id, v_product.id, v_batch_id, 'STOCK_RECEIVED', v_quantity,
      v_bay.id, v_user_id, p_operation_key, 'Stock received from operations UI'
    );

    return jsonb_build_object(
      'message', (p_payload ->> 'container') || ' received into inventory.'
    );
  end if;

  if p_section = 'inventory' and p_action = 'reserve' then
    if not current_user_has_role('WAREHOUSE') and not current_user_has_role('ADMIN') then
      raise exception 'Warehouse or administrator role required';
    end if;

    select * into v_container
    from inventory_containers
    where container_id = p_payload ->> 'container'
    for update;
    if not found then raise exception 'Container was not found'; end if;

    select * into v_job
    from job_orders
    where order_number = p_payload ->> 'order'
      and status not in ('COMPLETED', 'CANCELLED');
    if not found then raise exception 'Open job order was not found'; end if;

    v_quantity := (p_payload ->> 'reserved_weight')::numeric;
    select coalesce(sum(quantity_kg), 0) into v_reserved
    from inventory_reservations
    where container_id = v_container.id and released_at is null and consumed_at is null;
    if v_quantity <= 0 or v_reserved + v_quantity > v_container.current_weight_kg then
      raise exception 'Insufficient unreserved container stock';
    end if;

    insert into inventory_reservations(
      job_order_id, container_id, quantity_kg, reserved_by
    ) values (v_job.id, v_container.id, v_quantity, v_user_id)
    returning id into v_id;

    update inventory_containers set status = 'RESERVED', version = version + 1
    where id = v_container.id and current_weight_kg > 0;

    insert into audit_logs(entity_type, entity_id, action, user_id, after_data, operation_key)
    values (
      'inventory_reservation', v_id, 'CREATE', v_user_id,
      jsonb_build_object('container_id', v_container.id, 'job_order_id', v_job.id, 'quantity_kg', v_quantity),
      p_operation_key
    );
    return jsonb_build_object('message', 'Stock reservation ' || left(v_id::text, 8) || ' created.');
  end if;

  if p_section = 'inventory' and p_action = 'repack' then
    select * into v_container
    from inventory_containers
    where container_id = p_payload ->> 'container';
    if not found then raise exception 'Source container was not found'; end if;

    select * into v_bay
    from warehouse_bays
    where (lower(name) = lower(p_payload ->> 'bay') or bay_number = p_payload ->> 'bay') and active;
    if not found then raise exception 'Warehouse bay was not found'; end if;

    if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
      raise exception 'At least one destination weight is required';
    end if;

    v_id := repack_inventory_container(
      v_container.id, v_bay.id, p_operation_key, v_items, p_payload ->> 'reason'
    );
    return jsonb_build_object(
      'message', jsonb_array_length(v_items) || ' destination containers created.'
    );
  end if;

  if p_section = 'job-orders' and p_action = 'create' then
    if not current_user_has_role('ADMIN') and not current_user_has_role('TEAM_LEADER') then
      raise exception 'Administrator or team leader role required';
    end if;
    select * into v_product
    from products
    where lower(name) = lower(p_payload ->> 'product') and active;
    if not found then raise exception 'Product was not found'; end if;

    insert into job_orders(
      order_number, customer, product_id, required_kg, priority,
      planned_start_at, due_at, weight_per_box_kg, boxes_per_pallet,
      status, created_by
    ) values (
      p_payload ->> 'order', p_payload ->> 'customer', v_product.id,
      (p_payload ->> 'required_weight')::numeric,
      upper(coalesce(p_payload ->> 'priority', 'Normal')),
      now(), now() + interval '2 days',
      (coalesce(p_payload ->> 'weight_per_box', '10'))::numeric,
      (coalesce(p_payload ->> 'boxes_per_pallet', '32'))::integer,
      'AWAITING_STOCK', v_user_id
    ) returning id into v_id;

    insert into job_order_materials(job_order_id, product_id, required_kg)
    values (v_id, v_product.id, (p_payload ->> 'required_weight')::numeric);

    insert into audit_logs(entity_type, entity_id, action, user_id, after_data, operation_key)
    values (
      'job_order', v_id, 'CREATE', v_user_id,
      jsonb_build_object('order_number', p_payload ->> 'order'), p_operation_key
    );
    return jsonb_build_object(
      'message', (p_payload ->> 'order') || ' created and awaiting stock.'
    );
  end if;

  if p_section = 'warehouse' and p_action = 'move' then
    if not current_user_has_role('WAREHOUSE') and not current_user_has_role('ADMIN') then
      raise exception 'Warehouse or administrator role required';
    end if;

    select * into v_container
    from inventory_containers
    where container_id = p_payload ->> 'container'
    for update;
    if not found then raise exception 'Container was not found'; end if;

    select * into v_bay
    from warehouse_bays
    where (lower(name) = lower(p_payload ->> 'bay') or bay_number = p_payload ->> 'bay') and active;
    if not found then raise exception 'Warehouse bay was not found'; end if;

    update inventory_containers set bay_id = v_bay.id, version = version + 1
    where id = v_container.id;

    insert into inventory_movements(
      container_id, product_id, batch_id, movement_type, quantity_kg,
      source_bay_id, destination_bay_id, user_id, operation_key, reason
    ) values (
      v_container.id, v_container.product_id, v_container.batch_id,
      'STOCK_TRANSFERRED', 0, v_container.bay_id, v_bay.id,
      v_user_id, p_operation_key, p_payload ->> 'reason'
    );
    return jsonb_build_object('message', 'Container moved and the transfer was recorded.');
  end if;

  if p_section = 'packaging' and p_action = 'receive' then
    if not current_user_has_role('WAREHOUSE') and not current_user_has_role('ADMIN') then
      raise exception 'Warehouse or administrator role required';
    end if;
    select * into v_material
    from packaging_materials
    where lower(sku) = lower(p_payload ->> 'sku') and active;
    if not found then raise exception 'Packaging material was not found'; end if;
    v_quantity := (p_payload ->> 'quantity')::numeric;
    if v_quantity <= 0 then raise exception 'Quantity must be greater than zero'; end if;

    insert into packaging_inventory(material_id, quantity)
    values (v_material.id, v_quantity)
    on conflict (material_id) do update
    set quantity = packaging_inventory.quantity + excluded.quantity,
        version = packaging_inventory.version + 1,
        updated_at = now();

    insert into packaging_movements(
      material_id, movement_type, quantity, user_id, operation_key, notes
    ) values (
      v_material.id, 'RECEIVED', v_quantity, v_user_id,
      p_operation_key, p_payload ->> 'reason'
    );
    return jsonb_build_object('message', v_quantity || ' packaging units received.');
  end if;

  if p_section = 'production' and p_action = 'start' then
    if not current_user_has_role('QC') and not current_user_has_role('ADMIN') then
      raise exception 'QC or administrator role required';
    end if;
    select * into v_job
    from job_orders
    where order_number = p_payload ->> 'order'
      and status not in ('COMPLETED', 'CANCELLED')
    for update;
    if not found then raise exception 'Open job order was not found'; end if;

    select id into v_shift_id from shifts
    where lower(name) = lower(p_payload ->> 'shift') and active;
    if v_shift_id is null then raise exception 'Shift was not found'; end if;
    if exists (
      select 1 from production_sessions
      where job_order_id = v_job.id and status = 'OPEN'
    ) then
      raise exception 'This job order already has an open production session';
    end if;

    insert into production_sessions(
      session_number, job_order_id, production_date, shift_id, qc_user_id,
      started_at, notes, status
    ) values (
      'PS-' || upper(substr(replace(p_operation_key, '-', ''), 1, 8)),
      v_job.id, (timezone('Pacific/Auckland', now()))::date, v_shift_id,
      v_user_id, now(), p_payload ->> 'notes', 'OPEN'
    ) returning id into v_id;

    update job_orders set status = 'IN_PROGRESS' where id = v_job.id;
    insert into audit_logs(entity_type, entity_id, action, user_id, after_data, operation_key)
    values (
      'production_session', v_id, 'START', v_user_id,
      jsonb_build_object('order_number', v_job.order_number), p_operation_key
    );
    return jsonb_build_object(
      'message', 'Production session ' || left(v_id::text, 8) || ' started.'
    );
  end if;

  if p_section = 'production' and p_action = 'record' then
    select * into v_session
    from production_sessions
    where session_number = p_payload ->> 'session' and status = 'OPEN';
    if not found then raise exception 'Open production session was not found'; end if;
    select * into v_container
    from inventory_containers
    where container_id = p_payload ->> 'container';
    if not found then raise exception 'Container was not found'; end if;
    if abs(
      (p_payload ->> 'consumed')::numeric
      - (p_payload ->> 'packed')::numeric
      - (coalesce(p_payload ->> 'waste', '0'))::numeric
    ) > 0.001 then
      raise exception 'Consumed weight must equal packed weight plus waste';
    end if;

    v_record_id := record_production_consumption(
      v_session.job_order_id, v_session.id, p_operation_key,
      (p_payload ->> 'consumed')::numeric, 0, 0,
      jsonb_build_array(jsonb_build_object(
        'container_id', v_container.id,
        'used_kg', (p_payload ->> 'consumed')::numeric
      )),
      p_payload ->> 'notes'
    );

    update production_records
    set packed_kg = (p_payload ->> 'packed')::numeric
    where id = v_record_id;

    update production_sessions
    set packed_kg = v_session.packed_kg + (p_payload ->> 'packed')::numeric,
        waste_kg = waste_kg + (coalesce(p_payload ->> 'waste', '0'))::numeric,
        remaining_weight_kg = greatest(
          (
            select required_kg - coalesce(sum(pr.packed_kg), 0)
            from job_orders jo
            left join production_sessions ps on ps.job_order_id = jo.id
            left join production_records pr on pr.production_session_id = ps.id
            where jo.id = v_session.job_order_id
            group by jo.required_kg
          ), 0
        )
    where id = v_session.id;

    if (coalesce(p_payload ->> 'waste', '0'))::numeric > 0 then
      select id into v_id from waste_categories
      where name = 'Processing loss';

      insert into production_waste(
        production_session_id, container_id, category_id, weight_kg,
        explanation, recorded_by
      ) values (
        v_session.id, v_container.id, v_id,
        (p_payload ->> 'waste')::numeric, 'Recorded from operations UI', v_user_id
      );

      insert into inventory_movements(
        container_id, product_id, batch_id, movement_type, quantity_kg,
        source_bay_id, related_production_session_id, user_id,
        operation_key, reason
      ) values (
        v_container.id, v_container.product_id, v_container.batch_id,
        'PRODUCTION_WASTE', (p_payload ->> 'waste')::numeric,
        v_container.bay_id, v_session.id, v_user_id,
        p_operation_key || ':waste', 'Production waste record ' || v_record_id
      );
    end if;

    return jsonb_build_object(
      'message', 'Production record ' || left(v_record_id::text, 8) || ' posted atomically.'
    );
  end if;

  if p_section = 'quality-control' and p_action = 'submit'
    and lower(p_payload ->> 'qc_action') = 'final' then
    select * into v_job
    from job_orders
    where order_number = p_payload ->> 'reference'
    for update;
    if not found then raise exception 'Job order was not found'; end if;

    v_id := complete_job_order_after_qc(
      v_job.id, 'PASS', true, p_payload ->> 'notes', p_operation_key
    );
    return jsonb_build_object('message', 'Final QC signed and the job order was completed.');
  end if;

  if p_section = 'quality-control' and p_action = 'submit' then
    select * into v_session
    from production_sessions
    where session_number = p_payload ->> 'reference' and status = 'OPEN'
    for update;
    if not found then raise exception 'Open production session was not found'; end if;

    v_id := submit_shift_handover(
      v_session.id, p_operation_key, p_payload ->> 'notes'
    );
    return jsonb_build_object('message', 'Shift handover signed.');
  end if;

  if p_section = 'settings' and p_action = 'save' then
    if not current_user_has_role('ADMIN') then
      raise exception 'Administrator role required';
    end if;
    if p_payload ->> 'key' is null or trim(p_payload ->> 'key') = '' then
      raise exception 'Setting key is required';
    end if;

    insert into application_settings(key, value, updated_by, updated_at)
    values (
      trim(p_payload ->> 'key'),
      case
        when p_payload ? 'value' then p_payload -> 'value'
        else '{}'::jsonb
      end,
      v_user_id,
      now()
    )
    on conflict (key) do update
    set value = excluded.value,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;

    insert into audit_logs(
      entity_type, action, user_id, after_data, operation_key
    ) values (
      'application_setting', 'UPDATE', v_user_id,
      jsonb_build_object('key', p_payload ->> 'key', 'value', p_payload -> 'value'),
      p_operation_key
    );
    return jsonb_build_object('message', 'Application setting saved.');
  end if;

  raise exception 'Unsupported % operation %', p_section, p_action;
end;
$$;

grant execute on function public.execute_operational_action(text, text, jsonb, text) to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.job_orders;
exception
  when duplicate_object then null;
  when undefined_object then null;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.production_sessions;
exception
  when duplicate_object then null;
  when undefined_object then null;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.inventory_containers;
exception
  when duplicate_object then null;
  when undefined_object then null;
end;
$$;
