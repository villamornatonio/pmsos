create or replace function public.receive_inventory_stock(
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
  v_product public.products%rowtype;
  v_bay public.warehouse_bays%rowtype;
  v_batch_id uuid;
  v_container_type_id uuid;
  v_container_id uuid;
  v_weight numeric;
  v_quantity integer;
  v_index integer;
  v_base_container text;
  v_container_number text;
  v_result jsonb;
  v_container_ids uuid[] := '{}';
begin
  if v_user_id is null then
    raise exception 'Authentication required';
  end if;
  if not public.current_user_has_role('WAREHOUSE')
    and not public.current_user_has_role('ADMIN') then
    raise exception 'Warehouse or administrator role required';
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

  select * into v_product
  from public.products
  where lower(name) = lower(p_payload ->> 'product') and active;
  if not found then raise exception 'Product was not found'; end if;

  select * into v_bay
  from public.warehouse_bays
  where (lower(name) = lower(p_payload ->> 'bay')
    or bay_number = p_payload ->> 'bay') and active;
  if not found then raise exception 'Warehouse bay was not found'; end if;

  v_weight := (p_payload ->> 'weight')::numeric;
  v_quantity := coalesce((p_payload ->> 'quantity')::integer, 1);
  if v_weight <= 0 then raise exception 'Weight per container must be greater than zero'; end if;
  if v_quantity < 1 or v_quantity > 100 then
    raise exception 'Container quantity must be between 1 and 100';
  end if;

  select id into v_container_type_id
  from public.container_types
  where active and (
    lower(name) = lower(coalesce(p_payload ->> 'container_type', 'Bin'))
    or lower(code) = lower(coalesce(p_payload ->> 'container_type', 'Bin'))
  );
  if v_container_type_id is null then
    raise exception 'Container type was not found';
  end if;

  select id into v_batch_id
  from public.processing_batches
  where batch_number = coalesce(
      nullif(trim(p_payload ->> 'batch'), ''),
      'LOT-' || upper(substr(replace(p_operation_key, '-', ''), 1, 12))
    )
    and product_id = v_product.id;
  if v_batch_id is null then
    insert into public.processing_batches(
      batch_number, product_id, processed_at, notes
    ) values (
      coalesce(
        nullif(trim(p_payload ->> 'batch'), ''),
        'LOT-' || upper(substr(replace(p_operation_key, '-', ''), 1, 12))
      ),
      v_product.id,
      coalesce((p_payload ->> 'processed_at')::timestamptz, now()),
      p_payload ->> 'notes'
    ) returning id into v_batch_id;
  end if;

  v_base_container := nullif(trim(p_payload ->> 'container'), '');
  if v_base_container is null then raise exception 'Container number is required'; end if;

  for v_index in 1..v_quantity loop
    v_container_number := case
      when v_quantity = 1 then v_base_container
      else v_base_container || '-' || lpad(v_index::text, 3, '0')
    end;

    insert into public.inventory_containers(
      container_id, product_id, batch_id, container_type_id,
      original_weight_kg, current_weight_kg, bay_id,
      received_by, status, notes
    ) values (
      v_container_number, v_product.id, v_batch_id, v_container_type_id,
      v_weight, v_weight, v_bay.id, v_user_id, 'AVAILABLE', p_payload ->> 'notes'
    ) returning id into v_container_id;
    v_container_ids := array_append(v_container_ids, v_container_id);

    insert into public.inventory_movements(
      container_id, product_id, batch_id, movement_type, quantity_kg,
      destination_bay_id, user_id, operation_key, reason
    ) values (
      v_container_id, v_product.id, v_batch_id, 'STOCK_RECEIVED', v_weight,
      v_bay.id, v_user_id,
      p_operation_key || case when v_quantity = 1 then '' else ':container:' || v_index end,
      'Stock received'
    );
  end loop;

  v_result := jsonb_build_object(
    'message', v_quantity || ' container' ||
      case when v_quantity = 1 then '' else 's' end ||
      ' received (' || round(v_weight * v_quantity, 3) || ' kg total).',
    'quantity', v_quantity,
    'weight_per_container_kg', v_weight,
    'total_weight_kg', v_weight * v_quantity,
    'container_ids', to_jsonb(v_container_ids)
  );
  insert into public.idempotent_operations(
    operation_key, section, action, entity_id, result
  ) values (
    p_operation_key, 'inventory', 'receive', v_container_id, v_result
  );
  insert into public.audit_logs(
    entity_type, entity_id, action, user_id, after_data, operation_key
  ) values (
    'inventory', v_container_id, 'RECEIVE', v_user_id, v_result, p_operation_key
  );
  return v_result;
end;
$$;

grant execute on function public.receive_inventory_stock(jsonb, text) to authenticated;
