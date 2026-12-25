create or replace view public.settings_module_records
with (security_invoker = true) as
select
  'setting'::text entity,
  s.key::text name,
  s.key::text record_id,
  s.value::text configuration,
  true active,
  s.updated_at,
  concat_ws(' ', s.key, s.value::text) search_text
from public.application_settings s
union all
select
  'bay',
  b.bay_number || ' · ' || b.name,
  b.id::text,
  coalesce(b.capacity_kg::text || ' kg capacity', 'No capacity limit'),
  b.active,
  b.updated_at,
  concat_ws(' ', b.bay_number, b.name, b.capacity_kg::text)
from public.warehouse_bays b
union all
select
  'product',
  p.product_code || ' · ' || p.name,
  p.id::text,
  p.unit_of_measure,
  p.active,
  p.updated_at,
  concat_ws(' ', p.product_code, p.name, p.unit_of_measure)
from public.products p
union all
select
  'container-type',
  c.code || ' · ' || c.name,
  c.id::text,
  'Container master',
  c.active,
  c.created_at,
  concat_ws(' ', c.code, c.name)
from public.container_types c
union all
select
  'packaging-material',
  m.sku || ' · ' || m.name,
  m.id::text,
  m.minimum_stock::text || ' minimum',
  m.active,
  m.updated_at,
  concat_ws(' ', m.sku, m.name, m.minimum_stock::text)
from public.packaging_materials m;

grant select on public.settings_module_records to authenticated;
