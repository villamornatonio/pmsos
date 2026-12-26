create or replace function public.edit_inventory_container(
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
  v_container public.inventory_containers%rowtype;
  v_bay_id uuid;
  v_type_id uuid;
  v_before jsonb;
  v_result jsonb;
  v_new_container_id text := nullif(trim(p_payload ->> 'new_container'), '');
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
  if v_new_container_id is null then
    raise exception 'New container number is required';
  end if;

  select result into v_result
  from public.idempotent_operations
  where operation_key = p_operation_key;
  if found then
    return v_result;
  end if;

  select * into v_container
  from public.inventory_containers
  where container_id = nullif(trim(p_payload ->> 'container'), '')
  for update;
  if not found then
    raise exception 'Container was not found';
  end if;

  v_before := to_jsonb(v_container);
  if nullif(trim(p_payload ->> 'bay'), '') is not null then
    select id into v_bay_id
    from public.warehouse_bays
    where active and (
      bay_number = trim(p_payload ->> 'bay')
      or lower(name) = lower(trim(p_payload ->> 'bay'))
    );
    if v_bay_id is null then
      raise exception 'Warehouse bay was not found';
    end if;
  end if;
  if nullif(trim(p_payload ->> 'container_type'), '') is not null then
    select id into v_type_id
    from public.container_types
    where active and (
      code = trim(p_payload ->> 'container_type')
      or lower(name) = lower(trim(p_payload ->> 'container_type'))
    );
    if v_type_id is null then
      raise exception 'Container type was not found';
    end if;
  end if;

  update public.inventory_containers
  set container_id = v_new_container_id,
      bay_id = coalesce(v_bay_id, bay_id),
      container_type_id = coalesce(v_type_id, container_type_id),
      notes = nullif(trim(p_payload ->> 'notes'), ''),
      version = version + 1,
      updated_at = now()
  where id = v_container.id
  returning jsonb_build_object(
    'message', 'Container updated to ' || container_id || '.',
    'container_id', container_id
  ) into v_result;

  insert into public.idempotent_operations(
    operation_key, section, action, entity_id, result
  ) values (
    p_operation_key, 'inventory', 'edit', v_container.id, v_result
  );
  insert into public.audit_logs(
    entity_type, entity_id, action, user_id,
    before_data, after_data, operation_key
  )
  select
    'inventory_container', v_container.id, 'EDIT', v_user_id,
    v_before, to_jsonb(c), p_operation_key
  from public.inventory_containers c
  where c.id = v_container.id;

  return v_result;
end;
$$;

revoke all on function public.edit_inventory_container(jsonb, text) from public;
revoke all on function public.edit_inventory_container(jsonb, text) from anon;
grant execute on function public.edit_inventory_container(jsonb, text)
  to authenticated;
