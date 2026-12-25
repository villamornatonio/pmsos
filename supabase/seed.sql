insert into public.product_categories (name, description) values
  ('Beef', 'Beef-derived pet food ingredients'),
  ('Chicken', 'Chicken-derived pet food ingredients')
on conflict (name) do nothing;

insert into public.products (
  product_code, name, category_id, description, unit_of_measure
)
select 'BT-001', 'Beef Tendons', id, 'Natural beef tendon product', 'kg'
from public.product_categories where name = 'Beef'
on conflict (product_code) do nothing;

insert into public.products (
  product_code, name, category_id, description, unit_of_measure
)
select 'CN-001', 'Chicken Necks', id, 'Natural chicken neck product', 'kg'
from public.product_categories where name = 'Chicken'
on conflict (product_code) do nothing;

insert into public.products (
  product_code, name, category_id, description, unit_of_measure
)
select 'CF-001', 'Chicken Feet', id, 'Natural chicken feet product', 'kg'
from public.product_categories where name = 'Chicken'
on conflict (product_code) do nothing;

insert into public.products (
  product_code, name, category_id, description, unit_of_measure
)
select 'BL-001', 'Beef Liver', id, 'Natural beef liver product', 'kg'
from public.product_categories where name = 'Beef'
on conflict (product_code) do nothing;

insert into public.warehouse_bays (bay_number, name, description, capacity_kg) values
  ('01', 'Bay 01', 'Primary cold-stock storage', 3500),
  ('02', 'Bay 02', 'Chicken product storage', 3000),
  ('03', 'Bay 03', 'Chicken product overflow', 1800),
  ('04', 'Bay 04', 'Leftover boxes and partials', 1500),
  ('05', 'Bay 05', 'Beef product overflow', 2200)
on conflict (bay_number) do nothing;

insert into public.container_types (name, code) values
  ('Bin', 'BIN'),
  ('Box', 'BOX')
on conflict (code) do nothing;

insert into public.shifts (name, start_time, end_time) values
  ('Morning shift', '05:00', '13:00'),
  ('Day shift', '13:00', '21:00'),
  ('Night shift', '21:00', '05:00')
on conflict (name) do nothing;

insert into public.packaging_materials (name, sku, minimum_stock, unit_of_measure) values
  ('10 kg Carton', 'CTN-10KG', 1000, 'unit'),
  ('12 kg Plastic Bag', 'BAG-12KG', 800, 'unit'),
  ('Beef Product Label', 'LBL-BEEF', 500, 'unit'),
  ('Standard Packaging Liner', 'LNR-STD', 300, 'unit')
on conflict (sku) do nothing;

insert into public.packaging_inventory(material_id, quantity)
select id, 0 from public.packaging_materials
on conflict (material_id) do nothing;
