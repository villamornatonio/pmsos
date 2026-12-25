create or replace function public.bulk_import_operational_rows(
  p_section text,
  p_rows jsonb,
  p_operation_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row jsonb;
  v_index integer := 0;
  v_action text;
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Import must contain at least one data row';
  end if;
  if jsonb_array_length(p_rows) > 1000 then
    raise exception 'Import is limited to 1000 rows per file';
  end if;
  if p_section = 'inventory' then
    if not current_user_has_role('ADMIN') and not current_user_has_role('WAREHOUSE') then
      raise exception 'Warehouse or administrator role required';
    end if;
    v_action := 'receive';
  elsif p_section = 'job-orders' then
    if not current_user_has_role('ADMIN') then
      raise exception 'Administrator role required';
    end if;
    v_action := 'create';
  else
    raise exception 'Bulk import is not supported for %', p_section;
  end if;

  for v_row in select value from jsonb_array_elements(p_rows)
  loop
    v_index := v_index + 1;
    begin
      v_result := execute_operational_action(
        p_section,
        v_action,
        v_row,
        p_operation_key || ':row:' || v_index::text
      );
    exception
      when others then
        raise exception 'Import row % failed: %', v_index, sqlerrm;
    end;
  end loop;

  insert into audit_logs(
    entity_type, action, user_id, after_data, operation_key
  ) values (
    p_section, 'BULK_IMPORT', auth.uid(),
    jsonb_build_object('row_count', v_index),
    p_operation_key
  );
  return jsonb_build_object(
    'message', v_index || ' rows imported successfully.',
    'row_count', v_index
  );
end;
$$;

grant execute on function public.bulk_import_operational_rows(text, jsonb, text) to authenticated;
