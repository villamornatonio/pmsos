insert into auth.users (id, email, raw_user_meta_data) values
  ('10000000-0000-4000-8000-000000000001', 'admin@pms.local', '{"full_name":"System Administrator"}'),
  ('10000000-0000-4000-8000-000000000002', 'm.taylor@pms.local', '{"full_name":"M. Taylor"}'),
  ('10000000-0000-4000-8000-000000000003', 'j.patel@pms.local', '{"full_name":"J. Patel"}'),
  ('10000000-0000-4000-8000-000000000004', 's.morgan@pms.local', '{"full_name":"S. Morgan"}'),
  ('10000000-0000-4000-8000-000000000005', 'r.wilson@pms.local', '{"full_name":"R. Wilson"}');

insert into public.user_roles (user_id, role_id, assigned_by)
select u.id, r.id, '10000000-0000-4000-8000-000000000001'
from (values
  ('admin@pms.local', 'ADMIN'),
  ('m.taylor@pms.local', 'QC'),
  ('j.patel@pms.local', 'QC'),
  ('s.morgan@pms.local', 'WAREHOUSE'),
  ('r.wilson@pms.local', 'TEAM_LEADER')
) as assignments(email, role_code)
join auth.users u on u.email = assignments.email
join public.roles r on r.code = assignments.role_code;

insert into public.product_categories (id, name, description) values
  ('dea60308-472f-4c11-a3fa-86a1d7e59cc9', 'Red Meat', 'Beef and related products'),
  ('0496ec8d-9fce-4c16-856b-02c3a84695e7', 'Poultry', 'Chicken and poultry products'),
  ('ccf45caf-aed0-4903-87c9-401e5d103ada', 'Organ Meat', 'Liver and organ products');

insert into public.products (id, product_code, name, category_id, description) values
  ('f55a3e2a-8450-4486-85bb-80b44b3101b2', 'BT', 'Beef Tendons', 'dea60308-472f-4c11-a3fa-86a1d7e59cc9', 'Raw beef tendon product'),
  ('28bff1c3-d4a5-41da-9347-4b93ce8ba4e7', 'CN', 'Chicken Necks', '0496ec8d-9fce-4c16-856b-02c3a84695e7', 'Raw chicken neck product'),
  ('04087f55-3fc9-46b0-9d50-9d6bfb4f422d', 'CF', 'Chicken Feet', '0496ec8d-9fce-4c16-856b-02c3a84695e7', 'Raw chicken feet product'),
  ('ddb11ca8-85a2-4343-9453-92e12b261bb1', 'BL', 'Beef Liver', 'ccf45caf-aed0-4903-87c9-401e5d103ada', 'Raw beef liver product');

insert into public.processing_batches (id, batch_number, product_id, processed_at) values
  ('30000000-0000-4000-8000-000000000001', 'LOT-BT-2406', 'f55a3e2a-8450-4486-85bb-80b44b3101b2', now() - interval '2 days'),
  ('30000000-0000-4000-8000-000000000002', 'LOT-CN-2381', '28bff1c3-d4a5-41da-9347-4b93ce8ba4e7', now() - interval '2 days'),
  ('30000000-0000-4000-8000-000000000003', 'LOT-CF-2412', '04087f55-3fc9-46b0-9d50-9d6bfb4f422d', now() - interval '1 day'),
  ('30000000-0000-4000-8000-000000000004', 'LOT-BL-2398', 'ddb11ca8-85a2-4343-9453-92e12b261bb1', now() - interval '3 days');

insert into public.warehouse_bays (id, bay_number, name, description, capacity_kg) values
  ('20000000-0000-4000-8000-000000000001', '01', 'Raw Materials Bay 1', 'Primary receiving and bulk storage bay', 8000),
  ('20000000-0000-4000-8000-000000000002', '02', 'Raw Materials Bay 2', 'Secondary bulk storage bay', 7000),
  ('20000000-0000-4000-8000-000000000003', '03', 'Leftover & Repack Bay', 'Small boxes and leftover product', 5000),
  ('20000000-0000-4000-8000-000000000004', '04', 'QC Hold Bay', 'Quarantine and discrepancy review', 3000);

insert into public.container_types (id, name, code) values
  ('25000000-0000-4000-8000-000000000001', 'Bin', 'BIN'),
  ('25000000-0000-4000-8000-000000000002', 'Box', 'BOX');

insert into public.inventory_containers (
  id, container_id, product_id, batch_id, container_type_id,
  original_weight_kg, current_weight_kg, bay_id, received_by, status
) values
  ('40000000-0000-4000-8000-000000000001', 'BIN-001', 'f55a3e2a-8450-4486-85bb-80b44b3101b2', '30000000-0000-4000-8000-000000000001', '25000000-0000-4000-8000-000000000001', 50, 38, '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', 'PARTIALLY_USED'),
  ('40000000-0000-4000-8000-000000000002', 'BOX-101', 'f55a3e2a-8450-4486-85bb-80b44b3101b2', '30000000-0000-4000-8000-000000000001', '25000000-0000-4000-8000-000000000002', 5, 5, '20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000004', 'AVAILABLE'),
  ('40000000-0000-4000-8000-000000000003', 'BIN-008', '28bff1c3-d4a5-41da-9347-4b93ce8ba4e7', '30000000-0000-4000-8000-000000000002', '25000000-0000-4000-8000-000000000001', 240, 180, '20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000004', 'RESERVED'),
  ('40000000-0000-4000-8000-000000000004', 'BIN-022', '04087f55-3fc9-46b0-9d50-9d6bfb4f422d', '30000000-0000-4000-8000-000000000003', '25000000-0000-4000-8000-000000000001', 22, 22, '20000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000004', 'QUARANTINED'),
  ('40000000-0000-4000-8000-000000000005', 'BIN-031', 'ddb11ca8-85a2-4343-9453-92e12b261bb1', '30000000-0000-4000-8000-000000000004', '25000000-0000-4000-8000-000000000001', 320, 320, '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000004', 'AVAILABLE');

insert into public.packaging_materials (id, name, sku, minimum_stock) values
  ('80000000-0000-4000-8000-000000000001', '10 kg Cartons', 'PKG-CRT-10', 1000),
  ('80000000-0000-4000-8000-000000000002', 'Plastic Freezer Bags', 'PKG-BAG-20', 2000),
  ('80000000-0000-4000-8000-000000000003', 'Product Labels', 'PKG-LBL-STD', 5000),
  ('80000000-0000-4000-8000-000000000004', 'Packaging Liners', 'PKG-LNR-10', 500);

insert into public.packaging_inventory (material_id, quantity) values
  ('80000000-0000-4000-8000-000000000001', 840),
  ('80000000-0000-4000-8000-000000000002', 12400),
  ('80000000-0000-4000-8000-000000000003', 18250),
  ('80000000-0000-4000-8000-000000000004', 320);

insert into public.job_orders (
  id, order_number, customer, product_id, required_kg, priority,
  planned_start_at, due_at, weight_per_box_kg, boxes_per_pallet,
  status, created_by
) values
  ('60000000-0000-4000-8000-000000000001', 'JO-2026-184', 'North Bark Foods', 'f55a3e2a-8450-4486-85bb-80b44b3101b2', 1000, 'URGENT', now(), now() + interval '1 day', 10, 32, 'IN_PROGRESS', '10000000-0000-4000-8000-000000000001'),
  ('60000000-0000-4000-8000-000000000002', 'JO-2026-183', 'K9 Essentials', '28bff1c3-d4a5-41da-9347-4b93ce8ba4e7', 800, 'HIGH', now(), now() + interval '2 days', 10, 32, 'IN_PROGRESS', '10000000-0000-4000-8000-000000000001'),
  ('60000000-0000-4000-8000-000000000003', 'JO-2026-181', 'Rawfed NZ', '04087f55-3fc9-46b0-9d50-9d6bfb4f422d', 600, 'NORMAL', now(), now() + interval '3 days', 10, 32, 'QC_PENDING', '10000000-0000-4000-8000-000000000001'),
  ('60000000-0000-4000-8000-000000000004', 'JO-2026-179', 'Pure Pet Co', 'ddb11ca8-85a2-4343-9453-92e12b261bb1', 450, 'NORMAL', now(), now() + interval '4 days', 10, 32, 'AWAITING_STOCK', '10000000-0000-4000-8000-000000000001');

insert into public.job_order_materials (job_order_id, product_id, required_kg)
select id, product_id, required_kg from public.job_orders;

insert into public.inventory_reservations (
  id, job_order_id, container_id, quantity_kg, reserved_by
) values (
  '50000000-0000-4000-8000-000000000001',
  '60000000-0000-4000-8000-000000000002',
  '40000000-0000-4000-8000-000000000003',
  180,
  '10000000-0000-4000-8000-000000000004'
);

insert into public.shifts (name, start_time, end_time) values
  ('Morning', '06:00', '14:00'),
  ('Afternoon', '14:00', '22:00'),
  ('Night', '22:00', '06:00');

insert into public.production_sessions (
  id, session_number, job_order_id, production_date, shift_id, qc_user_id,
  started_at, packed_kg, boxes_completed, pallets_completed, waste_kg,
  unexplained_variance_kg, status
)
select
  '70000000-0000-4000-8000-000000000001',
  'PS-184-MORNING',
  '60000000-0000-4000-8000-000000000001',
  (timezone('Pacific/Auckland', now()))::date,
  id,
  '10000000-0000-4000-8000-000000000002',
  now() - interval '1 hour',
  720,
  72,
  3,
  8.5,
  0.8,
  'OPEN'
from public.shifts where name = 'Morning';

do $history$
declare
  day_offset integer;
  production_day date;
  product_ids uuid[] := array[
    'f55a3e2a-8450-4486-85bb-80b44b3101b2'::uuid,
    '28bff1c3-d4a5-41da-9347-4b93ce8ba4e7'::uuid,
    '04087f55-3fc9-46b0-9d50-9d6bfb4f422d'::uuid,
    'ddb11ca8-85a2-4343-9453-92e12b261bb1'::uuid
  ];
  qc_ids uuid[] := array[
    '10000000-0000-4000-8000-000000000002'::uuid,
    '10000000-0000-4000-8000-000000000003'::uuid
  ];
  shift_names text[] := array['Morning', 'Afternoon', 'Night'];
  order_id uuid;
  session_id uuid;
  record_id uuid;
  v_product_id uuid;
  activity_container_id uuid;
  activity_batch_id uuid;
  activity_bay_id uuid;
  shift_id uuid;
  qc_id uuid;
  packed numeric;
  waste numeric;
  boxes integer;
begin
  for day_offset in 1..31 loop
    production_day := ((now() at time zone 'Pacific/Auckland')::date - day_offset);
    order_id := md5('pms-history-order-' || production_day::text)::uuid;
    session_id := md5('pms-history-session-' || production_day::text)::uuid;
    record_id := md5('pms-history-record-' || production_day::text)::uuid;
    v_product_id := product_ids[1 + (day_offset % array_length(product_ids, 1))];
    qc_id := qc_ids[1 + (day_offset % array_length(qc_ids, 1))];
    packed := 480 + (day_offset * 37 % 920);
    waste := round((packed * (0.004 + (day_offset % 5) * 0.001))::numeric, 3);
    boxes := ceil(packed / 10)::integer;
    select id into shift_id
    from public.shifts
    where name = shift_names[1 + (day_offset % array_length(shift_names, 1))];
    select id, batch_id, bay_id
      into activity_container_id, activity_batch_id, activity_bay_id
    from public.inventory_containers
    where product_id = v_product_id and current_weight_kg > 0
    order by container_id
    limit 1;

    insert into public.job_orders (
      id, order_number, customer, product_id, required_kg, priority,
      planned_start_at, due_at, weight_per_box_kg, boxes_per_pallet,
      status, created_by, created_at, updated_at
    ) values (
      order_id,
      'HIST-' || to_char(production_day, 'YYYYMMDD'),
      case day_offset % 4
        when 0 then 'Canterbury Pet Nutrition'
        when 1 then 'North Bark Foods'
        when 2 then 'K9 Essentials'
        else 'Rawfed NZ'
      end,
      v_product_id, packed, (array['NORMAL', 'HIGH', 'URGENT'])[1 + (day_offset % 3)],
      production_day::timestamp at time zone 'Pacific/Auckland',
      (production_day + 1)::timestamp at time zone 'Pacific/Auckland',
      10, 32, 'COMPLETED', '10000000-0000-4000-8000-000000000001',
      production_day::timestamp at time zone 'Pacific/Auckland',
      (production_day::timestamp + interval '8 hours') at time zone 'Pacific/Auckland'
    ) on conflict (id) do nothing;

    insert into public.job_order_materials (job_order_id, product_id, required_kg)
    values (order_id, v_product_id, packed)
    on conflict (job_order_id, product_id) do nothing;

    insert into public.production_sessions (
      id, session_number, job_order_id, production_date, shift_id, qc_user_id,
      started_at, ended_at, starting_weight_kg, packed_kg, boxes_completed,
      pallets_completed, remaining_weight_kg, waste_kg,
      unexplained_variance_kg, notes, status, created_at, updated_at
    ) values (
      session_id, 'HIST-PS-' || to_char(production_day, 'YYYYMMDD'),
      order_id, production_day, shift_id, qc_id,
      (production_day::timestamp + interval '6 hours') at time zone 'Pacific/Auckland',
      (production_day::timestamp + interval '8 hours') at time zone 'Pacific/Auckland',
      packed + waste, packed, boxes, ceil(boxes / 32.0)::integer,
      0, waste, 0, 'Thirty-one day demonstration history', 'CLOSED',
      (production_day::timestamp + interval '6 hours') at time zone 'Pacific/Auckland',
      (production_day::timestamp + interval '8 hours') at time zone 'Pacific/Auckland'
    ) on conflict (id) do nothing;

    insert into public.production_records (
      id, production_session_id, packed_kg, boxes_completed,
      pallets_completed, recorded_at, recorded_by, operation_key, notes
    ) values (
      record_id, session_id, packed, boxes, ceil(boxes / 32.0)::integer,
      (production_day::timestamp + interval '8 hours') at time zone 'Pacific/Auckland',
      qc_id, 'seed-history-' || production_day::text,
      'Demonstration production record'
    ) on conflict (id) do nothing;

    insert into public.qc_shift_signoffs (
      production_session_id, packed_kg, boxes_completed, pallets_completed,
      handover_notes, signed_by, signed_at
    ) values (
      session_id, packed, boxes, ceil(boxes / 32.0)::integer,
      'Seeded signed handover', qc_id,
      (production_day::timestamp + interval '8 hours') at time zone 'Pacific/Auckland'
    ) on conflict (production_session_id) do nothing;

    insert into public.qc_final_signoffs (
      job_order_id, inspection_result, packed_kg, boxes_completed,
      pallets_completed, remaining_inventory_accounted, notes, signed_by, signed_at
    ) values (
      order_id, 'PASS', packed, boxes, ceil(boxes / 32.0)::integer,
      true, 'Seeded final sign-off', qc_id,
      (production_day::timestamp + interval '8 hours') at time zone 'Pacific/Auckland'
    ) on conflict (job_order_id) do nothing;

    insert into public.inventory_movements (
      container_id, product_id, batch_id, movement_type, quantity_kg,
      source_bay_id, related_job_order_id, related_production_session_id,
      user_id, operation_key, reason, created_at
    ) values (
      activity_container_id, v_product_id, activity_batch_id,
      'PRODUCTION_CONSUMPTION', 8 + (day_offset % 17),
      activity_bay_id, order_id, session_id, qc_id,
      'seed-activity-' || production_day::text,
      'Seeded production consumption activity',
      (production_day::timestamp + interval '8 hours') at time zone 'Pacific/Auckland'
    ) on conflict (operation_key) do nothing;
  end loop;
end
$history$;
