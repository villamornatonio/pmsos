do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'production_variances',
    'qc_shift_signoffs',
    'qc_final_signoffs',
    'packaging_inventory'
  ]
  loop
    begin
      execute format(
        'alter publication supabase_realtime add table public.%I',
        table_name
      );
    exception
      when duplicate_object then null;
      when undefined_object then null;
    end;
  end loop;
end
$$;
