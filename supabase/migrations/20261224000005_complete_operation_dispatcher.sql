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
  v_user_id uuid := auth.uid();
  v_id uuid;
  v_record_id uuid;
  v_role_id smallint;
  v_result jsonb;
  v_product public.products%rowtype;
  v_bay public.warehouse_bays%rowtype;
  v_container public.inventory_containers%rowtype;
  v_job public.job_orders%rowtype;
  v_session public.production_sessions%rowtype;
  v_material public.packaging_materials%rowtype;
  v_reservation public.inventory_reservations%rowtype;
  v_batch_id uuid;
  v_shift_id uuid;
  v_reserved numeric;
  v_quantity numeric;
  v_required numeric;
  v_available numeric;
  v_item jsonb;
  v_items jsonb;
  v_normalized_items jsonb := '[]'::jsonb;
  v_packaging_item record;
  v_timezone text;
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;
  if nullif(trim(p_operation_key), '') is null then
    raise exception 'Operation key is required';
  end if;

  select result into v_result
  from public.idempotent_operations
  where operation_key = p_operation_key;
  if found then
    return v_result;
  end if;

  if p_section = 'inventory' and p_action = 'receive' then
    if not current_user_has_role('WAREHOUSE') and not current_user_has_role('ADMIN') then
      raise exception 'Warehouse or administrator role required';
    end if;
    select * into v_product from products
    where lower(name) = lower(p_payload ->> 'product') and active;
    if not found then raise exception 'Product was not found'; end if;
    select * into v_bay from warehouse_bays
    where (lower(name) = lower(p_payload ->> 'bay') or bay_number = p_payload ->> 'bay') and active;
    if not found then raise exception 'Warehouse bay was not found'; end if;
    v_quantity := (p_payload ->> 'weight')::numeric;
    if v_quantity <= 0 then raise exception 'Weight must be greater than zero'; end if;

    select id into v_batch_id
    from processing_batches
    where batch_number = coalesce(
      nullif(trim(p_payload ->> 'batch'), ''),
      'LOT-' || upper(substr(replace(p_operation_key, '-', ''), 1, 12))
    )
      and product_id = v_product.id;
    if v_batch_id is null then
      insert into processing_batches(batch_number, product_id, processed_at, notes)
      values (
        coalesce(
          nullif(trim(p_payload ->> 'batch'), ''),
          'LOT-' || upper(substr(replace(p_operation_key, '-', ''), 1, 12))
        ),
        v_product.id, coalesce((p_payload ->> 'processed_at')::timestamptz, now()),
        p_payload ->> 'notes'
      ) returning id into v_batch_id;
    end if;

    select id into v_id from container_types
    where active and (
      lower(name) = lower(coalesce(p_payload ->> 'container_type', 'Bin'))
      or lower(code) = lower(coalesce(p_payload ->> 'container_type', 'Bin'))
    );
    if v_id is null then raise exception 'Container type was not found'; end if;

    insert into inventory_containers(
      container_id, product_id, batch_id, container_type_id,
      original_weight_kg, current_weight_kg, bay_id,
      received_by, status, notes
    ) values (
      p_payload ->> 'container', v_product.id, v_batch_id, v_id,
      v_quantity, v_quantity, v_bay.id, v_user_id, 'AVAILABLE', p_payload ->> 'notes'
    ) returning id into v_id;
    insert into inventory_movements(
      container_id, product_id, batch_id, movement_type, quantity_kg,
      destination_bay_id, user_id, operation_key, reason
    ) values (
      v_id, v_product.id, v_batch_id, 'STOCK_RECEIVED', v_quantity,
      v_bay.id, v_user_id, p_operation_key, 'Stock received'
    );
    v_result := jsonb_build_object('message', (p_payload ->> 'container') || ' received.', 'id', v_id);

  elsif p_section = 'inventory' and p_action = 'reserve' then
    if not current_user_has_role('WAREHOUSE') and not current_user_has_role('ADMIN') then
      raise exception 'Warehouse or administrator role required';
    end if;
    select * into v_container from inventory_containers
    where container_id = p_payload ->> 'container' for update;
    if not found then raise exception 'Container was not found'; end if;
    select * into v_job from job_orders
    where order_number = p_payload ->> 'order'
      and status not in ('COMPLETED', 'CANCELLED') for update;
    if not found then raise exception 'Open job order was not found'; end if;
    if v_job.product_id <> v_container.product_id then
      raise exception 'Container product does not match the job order';
    end if;
    select coalesce(sum(quantity_kg - consumed_kg), 0) into v_reserved
    from inventory_reservations
    where container_id = v_container.id and released_at is null and consumed_at is null;
    v_quantity := (p_payload ->> 'reserved_weight')::numeric;
    if v_quantity <= 0 or v_reserved + v_quantity > v_container.current_weight_kg then
      raise exception 'Insufficient unreserved container stock';
    end if;
    insert into inventory_reservations(job_order_id, container_id, quantity_kg, reserved_by)
    values (v_job.id, v_container.id, v_quantity, v_user_id)
    returning id into v_id;
    update inventory_containers set status = 'RESERVED', version = version + 1
    where id = v_container.id and current_weight_kg > 0;
    v_result := jsonb_build_object('message', 'Stock reservation created.', 'id', v_id);

  elsif p_section = 'inventory' and p_action = 'release-reservation' then
    if not current_user_has_role('WAREHOUSE') and not current_user_has_role('ADMIN') then
      raise exception 'Warehouse or administrator role required';
    end if;
    select ir.* into v_reservation
    from inventory_reservations ir
    where ir.id = (p_payload ->> 'reservation_id')::uuid
    for update;
    if not found or v_reservation.released_at is not null or v_reservation.consumed_at is not null then
      raise exception 'Open reservation was not found';
    end if;
    update inventory_reservations set released_at = now() where id = v_reservation.id;
    select * into v_container from inventory_containers where id = v_reservation.container_id for update;
    if not exists (
      select 1 from inventory_reservations
      where container_id = v_container.id
        and released_at is null and consumed_at is null
    ) then
      update inventory_containers
      set status = case
        when current_weight_kg = 0 then 'EMPTY'
        when current_weight_kg < original_weight_kg then 'PARTIALLY_USED'
        else 'AVAILABLE'
      end
      where id = v_container.id;
    end if;
    v_result := jsonb_build_object('message', 'Reservation released.', 'id', v_reservation.id);

  elsif p_section = 'inventory' and p_action = 'adjust' then
    if not current_user_has_role('ADMIN') then
      raise exception 'Administrator role required';
    end if;
    select * into v_container from inventory_containers
    where container_id = p_payload ->> 'container' for update;
    if not found then raise exception 'Container was not found'; end if;
    v_quantity := (p_payload ->> 'target_weight')::numeric;
    if v_quantity < 0 or v_quantity > v_container.original_weight_kg then
      raise exception 'Target weight is outside the container range';
    end if;
    update inventory_containers
    set current_weight_kg = v_quantity,
        status = case
          when v_quantity = 0 then 'EMPTY'
          when v_quantity < original_weight_kg then 'PARTIALLY_USED'
          else 'AVAILABLE'
        end,
        version = version + 1
    where id = v_container.id;
    insert into inventory_movements(
      container_id, product_id, batch_id, movement_type, quantity_kg,
      source_bay_id, destination_bay_id, user_id, operation_key, reason
    ) values (
      v_container.id, v_container.product_id, v_container.batch_id,
      'STOCK_ADJUSTMENT', abs(v_quantity - v_container.current_weight_kg),
      v_container.bay_id, v_container.bay_id, v_user_id, p_operation_key, p_payload ->> 'reason'
    );
    v_result := jsonb_build_object('message', 'Audited inventory adjustment committed.', 'id', v_container.id);

  elsif p_section = 'inventory' and p_action = 'write-off' then
    if not current_user_has_role('ADMIN') then
      raise exception 'Administrator role required';
    end if;
    select * into v_container from inventory_containers
    where container_id = p_payload ->> 'container' for update;
    if not found then raise exception 'Container was not found'; end if;
    v_quantity := (p_payload ->> 'weight')::numeric;
    if v_quantity <= 0 or v_quantity > v_container.current_weight_kg then
      raise exception 'Write-off quantity exceeds available stock';
    end if;
    if nullif(trim(p_payload ->> 'reason'), '') is null then
      raise exception 'Write-off reason is required';
    end if;
    update inventory_containers
    set current_weight_kg = current_weight_kg - v_quantity,
        status = case when current_weight_kg - v_quantity = 0 then 'EMPTY' else 'PARTIALLY_USED' end,
        version = version + 1
    where id = v_container.id;
    insert into inventory_movements(
      container_id, product_id, batch_id, movement_type, quantity_kg,
      source_bay_id, user_id, operation_key, reason
    ) values (
      v_container.id, v_container.product_id, v_container.batch_id,
      'STOCK_WRITTEN_OFF', v_quantity, v_container.bay_id,
      v_user_id, p_operation_key, p_payload ->> 'reason'
    );
    v_result := jsonb_build_object('message', 'Audited stock write-off committed.', 'id', v_container.id);

  elsif p_section = 'inventory' and p_action = 'return' then
    if not current_user_has_role('WAREHOUSE') and not current_user_has_role('QC')
      and not current_user_has_role('ADMIN') then
      raise exception 'Warehouse, QC or administrator role required';
    end if;
    select * into v_container from inventory_containers
    where container_id = p_payload ->> 'container' for update;
    if not found then raise exception 'Container was not found'; end if;
    v_quantity := (p_payload ->> 'weight')::numeric;
    if v_quantity <= 0 or v_container.current_weight_kg + v_quantity > v_container.original_weight_kg then
      raise exception 'Returned weight is outside the container range';
    end if;
    update inventory_containers
    set current_weight_kg = current_weight_kg + v_quantity,
        status = case
          when current_weight_kg + v_quantity = original_weight_kg then 'AVAILABLE'
          else 'PARTIALLY_USED'
        end,
        version = version + 1
    where id = v_container.id;
    insert into inventory_movements(
      container_id, product_id, batch_id, movement_type, quantity_kg,
      destination_bay_id, user_id, operation_key, reason
    ) values (
      v_container.id, v_container.product_id, v_container.batch_id,
      'STOCK_RETURNED', v_quantity, v_container.bay_id,
      v_user_id, p_operation_key, p_payload ->> 'reason'
    );
    v_result := jsonb_build_object('message', 'Stock returned to inventory.', 'id', v_container.id);

  elsif p_section = 'inventory' and p_action = 'repack' then
    select * into v_container from inventory_containers
    where container_id = p_payload ->> 'container';
    if not found then raise exception 'Source container was not found'; end if;
    select * into v_bay from warehouse_bays
    where (lower(name) = lower(p_payload ->> 'bay') or bay_number = p_payload ->> 'bay') and active;
    if not found then raise exception 'Warehouse bay was not found'; end if;
    v_id := repack_inventory_container(
      v_container.id, v_bay.id, p_operation_key,
      p_payload -> 'box_weights', p_payload ->> 'reason'
    );
    v_result := jsonb_build_object('message', 'Destination containers created.', 'id', v_id);

  elsif p_section = 'warehouse' and p_action = 'move' then
    if not current_user_has_role('WAREHOUSE') and not current_user_has_role('ADMIN') then
      raise exception 'Warehouse or administrator role required';
    end if;
    select * into v_container from inventory_containers
    where container_id = p_payload ->> 'container' for update;
    if not found then raise exception 'Container was not found'; end if;
    select * into v_bay from warehouse_bays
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
    v_result := jsonb_build_object('message', 'Container moved and audited.', 'id', v_container.id);

  elsif p_section = 'packaging' and p_action in ('receive', 'consume', 'issue', 'adjust') then
    if not current_user_has_role('WAREHOUSE') and not current_user_has_role('ADMIN') then
      raise exception 'Warehouse or administrator role required';
    end if;
    select * into v_material from packaging_materials
    where lower(sku) = lower(p_payload ->> 'sku') and active for update;
    if not found then raise exception 'Packaging material was not found'; end if;
    v_quantity := (p_payload ->> 'quantity')::numeric;
    if p_action = 'adjust' then
      if v_quantity < 0 then raise exception 'Adjustment target cannot be negative'; end if;
      select quantity into v_available from packaging_inventory where material_id = v_material.id
      for update;
      insert into packaging_inventory(material_id, quantity)
      values (v_material.id, v_quantity)
      on conflict (material_id) do update
      set quantity = excluded.quantity, version = version + 1, updated_at = now();
      v_quantity := abs(v_quantity - coalesce(v_available, 0));
    else
      if v_quantity <= 0 then raise exception 'Quantity must be greater than zero'; end if;
      select quantity into v_available from packaging_inventory where material_id = v_material.id
      for update;
      if p_action in ('consume', 'issue') and coalesce(v_available, 0) < v_quantity then
        raise exception 'Insufficient packaging stock';
      end if;
      insert into packaging_inventory(material_id, quantity)
      values (v_material.id, case when p_action = 'receive' then v_quantity else 0 end)
      on conflict (material_id) do update
      set quantity = packaging_inventory.quantity
        + case when p_action = 'receive' then excluded.quantity else -v_quantity end,
          version = packaging_inventory.version + 1, updated_at = now();
    end if;
    insert into packaging_movements(
      material_id, movement_type, quantity, related_job_order_id,
      user_id, operation_key, notes
    ) values (
      v_material.id,
      case p_action
        when 'receive' then 'RECEIVED'
        when 'consume' then 'CONSUMED'
        when 'issue' then 'ISSUED'
        else 'ADJUSTMENT'
      end,
      v_quantity, nullif(p_payload ->> 'order', '')::uuid, v_user_id,
      p_operation_key, p_payload ->> 'reason'
    );
    v_result := jsonb_build_object('message', 'Packaging stock updated.', 'id', v_material.id);

  elsif p_section = 'job-orders' and p_action = 'create' then
    if not current_user_has_role('ADMIN') then
      raise exception 'Administrator role required';
    end if;
    select * into v_product from products
    where lower(name) = lower(p_payload ->> 'product') and active;
    if not found then raise exception 'Product was not found'; end if;
    insert into job_orders(
      order_number, customer, product_id, required_kg, priority,
      planned_start_at, due_at, weight_per_box_kg, boxes_per_pallet,
      instructions, notes, status, created_by
    ) values (
      p_payload ->> 'order', p_payload ->> 'customer', v_product.id,
      (p_payload ->> 'required_weight')::numeric,
      upper(coalesce(p_payload ->> 'priority', 'NORMAL')),
      coalesce((p_payload ->> 'planned_start_at')::timestamptz, now()),
      coalesce((p_payload ->> 'due_at')::timestamptz, now() + interval '2 days'),
      (coalesce(p_payload ->> 'weight_per_box', '10'))::numeric,
      (coalesce(p_payload ->> 'boxes_per_pallet', '32'))::integer,
      p_payload ->> 'instructions', p_payload ->> 'notes',
      'AWAITING_STOCK', v_user_id
    ) returning id into v_id;
    insert into job_order_materials(job_order_id, product_id, required_kg)
    values (v_id, v_product.id, (p_payload ->> 'required_weight')::numeric);
    v_items := coalesce(p_payload -> 'packaging', '[]'::jsonb);
    for v_item in select value from jsonb_array_elements(v_items)
    loop
      select * into v_material from packaging_materials
      where lower(sku) = lower(v_item ->> 'sku') and active;
      if not found then raise exception 'Packaging material was not found'; end if;
      insert into job_order_packaging(job_order_id, material_id, required_quantity, mandatory)
      values (v_id, v_material.id, (v_item ->> 'quantity')::numeric, coalesce((v_item ->> 'mandatory')::boolean, true));
    end loop;
    v_result := jsonb_build_object('message', (p_payload ->> 'order') || ' created.', 'id', v_id);

  elsif p_section = 'job-orders' and p_action = 'release' then
    if not current_user_has_role('ADMIN') then
      raise exception 'Administrator role required';
    end if;
    select * into v_job from job_orders
    where order_number = p_payload ->> 'order' for update;
    if not found or v_job.status <> 'AWAITING_STOCK' then
      raise exception 'Job order is not awaiting stock';
    end if;
    select coalesce(sum(current_weight_kg), 0)
      - coalesce((
        select sum(quantity_kg - consumed_kg)
        from inventory_reservations ir
        where ir.container_id in (
          select id from inventory_containers where product_id = v_job.product_id
        )
        and ir.released_at is null and ir.consumed_at is null
      ), 0)
    into v_available
    from inventory_containers
    where product_id = v_job.product_id and status not in ('EMPTY', 'QUARANTINED');
    if v_available < v_job.required_kg then
      raise exception 'Required raw material is not available';
    end if;
    perform 1
    from job_order_packaging jop
    join packaging_inventory pi on pi.material_id = jop.material_id
    where jop.job_order_id = v_job.id and jop.mandatory
    order by pi.material_id
    for update of pi;
    for v_packaging_item in
      select jop.material_id, jop.required_quantity,
        coalesce(pi.quantity, 0) available,
        coalesce((
          select sum(pr.quantity)
          from packaging_reservations pr
          where pr.material_id = jop.material_id
            and pr.released_at is null and pr.consumed_at is null
        ), 0) reserved
      from job_order_packaging jop
      left join packaging_inventory pi on pi.material_id = jop.material_id
      where jop.job_order_id = v_job.id and jop.mandatory
    loop
      if v_packaging_item.available - v_packaging_item.reserved < v_packaging_item.required_quantity then
        raise exception 'Required packaging stock is not available';
      end if;
      insert into packaging_reservations(
        job_order_id, material_id, quantity, reserved_by
      ) values (
        v_job.id, v_packaging_item.material_id,
        v_packaging_item.required_quantity, v_user_id
      );
    end loop;

    v_required := v_job.required_kg;
    for v_container in
      select * from inventory_containers
      where product_id = v_job.product_id and status not in ('EMPTY', 'QUARANTINED')
      order by received_at, id
      for update
    loop
      select coalesce(sum(quantity_kg - consumed_kg), 0) into v_reserved
      from inventory_reservations
      where container_id = v_container.id and released_at is null and consumed_at is null;
      v_quantity := least(v_required, v_container.current_weight_kg - v_reserved);
      if v_quantity > 0 then
        insert into inventory_reservations(job_order_id, container_id, quantity_kg, reserved_by)
        values (v_job.id, v_container.id, v_quantity, v_user_id);
        update inventory_containers set status = 'RESERVED' where id = v_container.id;
        v_required := v_required - v_quantity;
      end if;
      exit when v_required = 0;
    end loop;
    if v_required > 0 then
      raise exception 'Unable to allocate required raw material';
    end if;
    update job_orders set status = 'READY_FOR_PRODUCTION' where id = v_job.id;
    v_result := jsonb_build_object('message', 'Materials verified and order released.', 'id', v_job.id);

  elsif p_section = 'job-orders' and p_action = 'edit' then
    if not current_user_has_role('ADMIN') then
      raise exception 'Administrator role required';
    end if;
    select * into v_job from job_orders
    where order_number = p_payload ->> 'order'
    for update;
    if not found or v_job.status in ('COMPLETED', 'CANCELLED') then
      raise exception 'Closed job order cannot be edited';
    end if;
    select * into v_product from products
    where lower(name) = lower(p_payload ->> 'product') and active;
    if not found then raise exception 'Product was not found'; end if;
    update job_orders
    set customer = coalesce(nullif(trim(p_payload ->> 'customer'), ''), customer),
        product_id = v_product.id,
        required_kg = coalesce((p_payload ->> 'required_weight')::numeric, required_kg),
        priority = upper(coalesce(nullif(p_payload ->> 'priority', ''), priority)),
        planned_start_at = coalesce((p_payload ->> 'planned_start_at')::timestamptz, planned_start_at),
        due_at = coalesce((p_payload ->> 'due_at')::timestamptz, due_at),
        weight_per_box_kg = coalesce((p_payload ->> 'weight_per_box')::numeric, weight_per_box_kg),
        boxes_per_pallet = coalesce((p_payload ->> 'boxes_per_pallet')::integer, boxes_per_pallet),
        instructions = coalesce(nullif(p_payload ->> 'instructions', ''), instructions),
        notes = coalesce(nullif(p_payload ->> 'notes', ''), notes),
        updated_at = now()
    where id = v_job.id
    returning id into v_id;
    update job_order_materials
    set product_id = v_product.id,
        required_kg = (p_payload ->> 'required_weight')::numeric
    where job_order_id = v_job.id;
    v_result := jsonb_build_object('message', 'Job order updated.', 'id', v_id);

  elsif p_section = 'job-orders' and p_action = 'assign' then
    if not current_user_has_role('ADMIN') then
      raise exception 'Administrator role required';
    end if;
    select * into v_job from job_orders
    where order_number = p_payload ->> 'order'
      and status not in ('COMPLETED', 'CANCELLED')
    for update;
    if not found then raise exception 'Open job order was not found'; end if;
    select p.id into v_id from profiles p
    join user_roles ur on ur.user_id = p.id
    join roles r on r.id = ur.role_id
    where lower(p.email) = lower(p_payload ->> 'qc_email')
      and p.active and r.code = 'QC';
    if v_id is null then raise exception 'Active QC user was not found'; end if;
    select id into v_shift_id from shifts
    where lower(name) = lower(p_payload ->> 'shift') and active;
    if v_shift_id is null then raise exception 'Shift was not found'; end if;
    insert into job_order_assignments(
      job_order_id, qc_user_id, shift_id, assigned_by, assigned_at
    ) values (
      v_job.id, v_id, v_shift_id, v_user_id, now()
    )
    on conflict (job_order_id) do update
    set qc_user_id = excluded.qc_user_id,
        shift_id = excluded.shift_id,
        assigned_by = excluded.assigned_by,
        assigned_at = now(),
        updated_at = now();
    v_result := jsonb_build_object(
      'message', 'QC and shift assigned.',
      'id', v_job.id
    );

  elsif p_section = 'job-orders' and p_action = 'status' then
    if not current_user_has_role('ADMIN') then
      raise exception 'Administrator role required';
    end if;
    select * into v_job from job_orders
    where order_number = p_payload ->> 'order'
    for update;
    if not found then raise exception 'Job order was not found'; end if;
    if upper(p_payload ->> 'status') not in (
      'DRAFT', 'AWAITING_STOCK', 'READY_FOR_PRODUCTION', 'IN_PROGRESS',
      'QC_PENDING', 'ON_HOLD', 'CANCELLED'
    ) then
      raise exception 'Status cannot be changed to an invalid or completed state';
    end if;
    if v_job.status = 'COMPLETED' then
      raise exception 'Completed orders require an audited correction workflow';
    end if;
    if upper(p_payload ->> 'status') = 'QC_PENDING' and (
      exists (
        select 1 from production_sessions
        where job_order_id = v_job.id and status = 'OPEN'
      )
      or (select coalesce(sum(packed_kg), 0) from production_sessions where job_order_id = v_job.id) < v_job.required_kg
      or exists (
        select 1
        from production_variances pv
        join production_sessions ps on ps.id = pv.production_session_id
        where ps.job_order_id = v_job.id
          and pv.approval_status = 'PENDING'
          and abs(pv.unexplained_variance_kg) > pv.tolerance_kg
      )
    ) then
      raise exception 'QC pending requires closed shifts, completed production, and resolved variances';
    end if;
    update job_orders
    set status = upper(p_payload ->> 'status'), updated_at = now()
    where id = v_job.id
    returning id into v_id;
    v_result := jsonb_build_object('message', 'Job order status updated.', 'id', v_id);

  elsif p_section = 'production' and p_action = 'start' then
    if not current_user_has_role('QC') and not current_user_has_role('ADMIN') then
      raise exception 'QC or administrator role required';
    end if;
    select * into v_job from job_orders
    where order_number = p_payload ->> 'order'
      and status not in ('COMPLETED', 'CANCELLED')
    for update;
    if not found then raise exception 'Open job order was not found'; end if;
    if v_job.status not in ('READY_FOR_PRODUCTION', 'IN_PROGRESS') then
      raise exception 'Job order must be released before production starts';
    end if;
    if not exists (
      select 1
      from job_order_assignments joa
      where joa.job_order_id = v_job.id
        and joa.qc_user_id = v_user_id
        and current_user_has_role('QC')
    ) and not current_user_has_role('ADMIN') then
      raise exception 'QC operator is not assigned to this job order';
    end if;
    select id into v_shift_id from shifts
    where lower(name) = lower(p_payload ->> 'shift') and active;
    if v_shift_id is null then raise exception 'Shift was not found'; end if;
    if exists (
      select 1 from production_sessions
      where job_order_id = v_job.id and status = 'OPEN'
    ) then
      raise exception 'This job order already has an open production session';
    end if;
    select coalesce(value ->> 'value', 'Pacific/Auckland') into v_timezone
    from application_settings where key = 'timezone';
    insert into production_sessions(
      session_number, job_order_id, production_date, shift_id,
      qc_user_id, started_at, notes, status
    ) values (
      'PS-' || upper(substr(replace(p_operation_key, '-', ''), 1, 12)),
      v_job.id, (timezone(coalesce(v_timezone, 'Pacific/Auckland'), now()))::date,
      v_shift_id, v_user_id, now(), p_payload ->> 'notes', 'OPEN'
    ) returning id into v_id;
    update job_orders set status = 'IN_PROGRESS' where id = v_job.id;
    v_result := jsonb_build_object('message', 'Production session started.', 'id', v_id);

  elsif p_section = 'production' and p_action = 'record' then
    select * into v_session from production_sessions
    where session_number = p_payload ->> 'session' and status = 'OPEN'
    for update;
    if not found then raise exception 'Open production session was not found'; end if;
    v_items := coalesce(p_payload -> 'containers', '[]'::jsonb);
    if jsonb_array_length(v_items) = 0 then
      v_items := jsonb_build_array(jsonb_build_object(
        'container', p_payload ->> 'container',
        'used_kg', coalesce(p_payload ->> 'consumed', '0'),
        'packed_kg', coalesce(p_payload ->> 'packed', '0'),
        'waste_kg', coalesce(p_payload ->> 'waste', '0'),
        'waste_category', coalesce(p_payload ->> 'waste_category', 'Processing loss'),
        'waste_explanation', p_payload ->> 'waste_explanation',
        'remaining_kg', nullif(p_payload ->> 'remaining', '')::numeric,
        'variance_explanation', p_payload ->> 'variance_explanation'
      ));
    end if;
    for v_item in select value from jsonb_array_elements(v_items)
    loop
      select * into v_container from inventory_containers
      where container_id = coalesce(v_item ->> 'container', v_item ->> 'container_id')
         or id::text = v_item ->> 'container_id';
      if not found then raise exception 'Container was not found'; end if;
      v_normalized_items := v_normalized_items || jsonb_build_array(
        jsonb_set(v_item, '{container_id}', to_jsonb(v_container.id::text), true)
      );
    end loop;
    v_record_id := record_production_consumption(
      v_session.job_order_id, v_session.id, p_operation_key,
      (p_payload ->> 'packed')::numeric,
      coalesce((p_payload ->> 'boxes')::integer, 0),
      coalesce((p_payload ->> 'pallets')::integer, 0),
      v_normalized_items, p_payload ->> 'notes'
    );
    v_result := jsonb_build_object('message', 'Production record posted atomically.', 'id', v_record_id);

  elsif p_section = 'quality-control' and p_action = 'handover' then
    select * into v_session from production_sessions
    where session_number = p_payload ->> 'reference' and status = 'OPEN'
    for update;
    if not found then raise exception 'Open production session was not found'; end if;
    v_id := submit_shift_handover(v_session.id, p_operation_key, p_payload ->> 'notes');
    v_result := jsonb_build_object('message', 'Shift handover signed.', 'id', v_id);

  elsif p_section = 'quality-control' and p_action = 'final' then
    select * into v_job from job_orders
    where order_number = p_payload ->> 'reference' for update;
    if not found then raise exception 'Job order was not found'; end if;
    v_id := complete_job_order_after_qc(
      v_job.id,
      coalesce(nullif(p_payload ->> 'inspection_result', ''), 'PASS'),
      coalesce((p_payload ->> 'remaining_accounted')::boolean, true),
      p_payload ->> 'notes',
      p_operation_key
    );
    v_result := jsonb_build_object('message', 'Final QC signed and order completed.', 'id', v_id);

  elsif p_section = 'quality-control' and p_action = 'review-variance' then
    v_id := review_production_variance(
      (p_payload ->> 'variance_id')::uuid,
      upper(p_payload ->> 'decision'),
      p_payload ->> 'notes',
      p_operation_key
    );
    v_result := jsonb_build_object('message', 'Variance review recorded.', 'id', v_id);

  elsif p_section = 'quality-control' and p_action = 'correct' then
    v_id := record_qc_correction(
      p_payload ->> 'reference',
      upper(p_payload ->> 'correction_type'),
      p_payload ->> 'notes',
      p_operation_key
    );
    v_result := jsonb_build_object('message', 'Audited QC correction recorded.', 'id', v_id);

  elsif p_section = 'settings' and p_action = 'save' then
    if not current_user_has_role('ADMIN') then
      raise exception 'Administrator role required';
    end if;
    if nullif(trim(p_payload ->> 'key'), '') is null then
      raise exception 'Setting key is required';
    end if;
    insert into application_settings(key, value, description, updated_by, updated_at)
    values (
      trim(p_payload ->> 'key'), p_payload -> 'value',
      p_payload ->> 'description', v_user_id, now()
    )
    on conflict (key) do update
    set value = excluded.value,
        description = coalesce(excluded.description, application_settings.description),
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at;
    v_result := jsonb_build_object('message', 'Application setting saved.');

  elsif p_section = 'master-data' and current_user_has_role('ADMIN') then
    if p_action = 'product' then
      insert into products(product_code, name, category_id, description, unit_of_measure, notes, active)
      select
        p_payload ->> 'code',
        p_payload ->> 'name',
        c.id,
        p_payload ->> 'description',
        coalesce(p_payload ->> 'unit', 'kg'),
        p_payload ->> 'notes',
        true
      from product_categories c
      where c.id::text = p_payload ->> 'category_id'
         or lower(c.name) = lower(p_payload ->> 'category')
      returning id into v_id;
      if v_id is null then raise exception 'Product category was not found'; end if;
    elsif p_action = 'category' then
      insert into product_categories(name, description)
      values (p_payload ->> 'name', p_payload ->> 'description') returning id into v_id;
    elsif p_action = 'bay' then
      insert into warehouse_bays(bay_number, name, description, capacity_kg, notes)
      values (
        p_payload ->> 'bay_number', p_payload ->> 'name',
        p_payload ->> 'description', nullif(p_payload ->> 'capacity_kg', '')::numeric,
        p_payload ->> 'notes'
      ) returning id into v_id;
    elsif p_action = 'container-type' then
      insert into container_types(name, code)
      values (p_payload ->> 'name', upper(p_payload ->> 'code')) returning id into v_id;
    elsif p_action = 'packaging-material' then
      insert into packaging_materials(
        name, sku, description, unit_of_measure, minimum_stock, notes
      ) values (
        p_payload ->> 'name', p_payload ->> 'sku', p_payload ->> 'description',
        coalesce(p_payload ->> 'unit', 'unit'),
        coalesce((p_payload ->> 'minimum_stock')::numeric, 0),
        p_payload ->> 'notes'
      ) returning id into v_id;
      insert into packaging_inventory(material_id, quantity) values (v_id, 0);
    elsif p_action = 'shift' then
      insert into shifts(name, start_time, end_time)
      values (
        p_payload ->> 'name', (p_payload ->> 'start_time')::time,
        (p_payload ->> 'end_time')::time
      ) returning id into v_id;
    elsif p_action = 'waste-category' then
      insert into waste_categories(name, requires_explanation)
      values (
        p_payload ->> 'name',
        coalesce((p_payload ->> 'requires_explanation')::boolean, false)
      ) returning id into v_id;
    elsif p_action = 'update' then
      v_items := coalesce(p_payload -> 'values', '{}'::jsonb);
      if p_payload ->> 'entity' = 'product' then
        update products
        set product_code = coalesce(v_items ->> 'code', product_code),
            name = coalesce(v_items ->> 'name', name),
            description = coalesce(v_items ->> 'description', description),
            unit_of_measure = coalesce(v_items ->> 'unit', unit_of_measure),
            notes = coalesce(v_items ->> 'notes', notes),
            active = coalesce((v_items ->> 'active')::boolean, active)
        where id = (p_payload ->> 'record_id')::uuid returning id into v_id;
      elsif p_payload ->> 'entity' = 'category' then
        update product_categories
        set name = coalesce(v_items ->> 'name', name),
            description = coalesce(v_items ->> 'description', description),
            active = coalesce((v_items ->> 'active')::boolean, active)
        where id = (p_payload ->> 'record_id')::uuid returning id into v_id;
      elsif p_payload ->> 'entity' = 'bay' then
        update warehouse_bays
        set name = coalesce(v_items ->> 'name', name),
            description = coalesce(v_items ->> 'description', description),
            capacity_kg = coalesce(nullif(v_items ->> 'capacity_kg', '')::numeric, capacity_kg),
            notes = coalesce(v_items ->> 'notes', notes),
            active = coalesce((v_items ->> 'active')::boolean, active)
        where id = (p_payload ->> 'record_id')::uuid returning id into v_id;
      elsif p_payload ->> 'entity' = 'container-type' then
        update container_types
        set name = coalesce(v_items ->> 'name', name),
            code = coalesce(upper(v_items ->> 'code'), code),
            active = coalesce((v_items ->> 'active')::boolean, active)
        where id = (p_payload ->> 'record_id')::uuid returning id into v_id;
      elsif p_payload ->> 'entity' = 'packaging-material' then
        update packaging_materials
        set name = coalesce(v_items ->> 'name', name),
            sku = coalesce(v_items ->> 'sku', sku),
            description = coalesce(v_items ->> 'description', description),
            unit_of_measure = coalesce(v_items ->> 'unit', unit_of_measure),
            minimum_stock = coalesce((v_items ->> 'minimum_stock')::numeric, minimum_stock),
            notes = coalesce(v_items ->> 'notes', notes),
            active = coalesce((v_items ->> 'active')::boolean, active)
        where id = (p_payload ->> 'record_id')::uuid returning id into v_id;
      elsif p_payload ->> 'entity' = 'shift' then
        update shifts
        set name = coalesce(v_items ->> 'name', name),
            start_time = coalesce((v_items ->> 'start_time')::time, start_time),
            end_time = coalesce((v_items ->> 'end_time')::time, end_time),
            active = coalesce((v_items ->> 'active')::boolean, active)
        where id = (p_payload ->> 'record_id')::uuid returning id into v_id;
      elsif p_payload ->> 'entity' = 'waste-category' then
        update waste_categories
        set name = coalesce(v_items ->> 'name', name),
            requires_explanation = coalesce((v_items ->> 'requires_explanation')::boolean, requires_explanation),
            active = coalesce((v_items ->> 'active')::boolean, active)
        where id = (p_payload ->> 'record_id')::uuid returning id into v_id;
      else
        raise exception 'Unsupported configuration entity %', p_payload ->> 'entity';
      end if;
      if v_id is null then raise exception 'Configuration record was not found'; end if;
    else
      raise exception 'Unsupported master-data operation %', p_action;
    end if;
    v_result := jsonb_build_object('message', 'Configuration record created.', 'id', v_id);

  else
    raise exception 'Unsupported % operation %', p_section, p_action;
  end if;

  insert into idempotent_operations(operation_key, section, action, entity_id, result)
  values (p_operation_key, p_section, p_action, coalesce(v_id, v_record_id), v_result);
  insert into audit_logs(
    entity_type, entity_id, action, user_id, after_data, operation_key
  ) values (
    p_section, coalesce(v_id, v_record_id), upper(replace(p_action, '-', '_')),
    v_user_id, v_result, p_operation_key
  );
  return v_result;
end;
$$;

grant execute on function public.execute_operational_action(text, text, jsonb, text) to authenticated;
