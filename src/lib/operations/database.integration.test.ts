import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { afterAll, describe, expect, it } from "vitest";

const testDatabaseUrl =
  process.env.PMS_TEST_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
const databaseSuite = testDatabaseUrl ? describe : describe.skip;
const pool = testDatabaseUrl ? new Pool({ connectionString: testDatabaseUrl }) : null;

afterAll(async () => {
  await pool?.end();
});

databaseSuite("transactional operations database", () => {
  it("receives stock idempotently and creates a ledger entry", async () => {
    await rollbackTransaction(async (client) => {
      const operationKey = randomUUID();
      await callOperation(client, "inventory", "receive", operationKey, {
        container: `TEST-${operationKey.slice(0, 8)}`,
        product: "Beef Liver",
        bay: "01",
        weight: 25,
        batch: `LOT-TEST-${operationKey.slice(0, 8)}`,
        container_type: "Bin",
      });

      await callOperation(client, "inventory", "receive", operationKey, {
        container: `TEST-${operationKey.slice(0, 8)}`,
        product: "Beef Liver",
        bay: "01",
        weight: 25,
        batch: `LOT-TEST-${operationKey.slice(0, 8)}`,
        container_type: "Bin",
      });
      const result = await client.query<{ containers: number; movements: number }>(
        `select
          (select count(*)::int from inventory_containers where container_id = $1) containers,
          (select count(*)::int from inventory_movements where operation_key = $2) movements`,
        [`TEST-${operationKey.slice(0, 8)}`, operationKey],
      );
      expect(result.rows[0]).toEqual({ containers: 1, movements: 1 });
    });
  });

  it("receives multiple physical containers as one idempotent transaction", async () => {
    await rollbackTransaction(async (client) => {
      const operationKey = randomUUID();
      const base = `BULK-${operationKey.slice(0, 8)}`;
      const payload = {
        container: base,
        product: "Beef Liver",
        bay: "01",
        quantity: 3,
        weight: 25,
        container_type: "Bin",
      };
      await callReceiveStock(client, payload, operationKey);
      await callReceiveStock(client, payload, operationKey);
      const result = await client.query<{
        containers: number;
        total_weight: string;
        movements: number;
      }>(
        `select
          count(*)::int containers,
          sum(current_weight_kg) total_weight,
          (select count(*)::int from inventory_movements
            where operation_key like $2 || ':%') movements
         from inventory_containers
         where container_id like $1 || '-%'`,
        [base, operationKey],
      );
      expect(result.rows[0]).toEqual({
        containers: 3,
        total_weight: "75.000",
        movements: 3,
      });
    });
  });

  it("prevents overlapping reservations beyond physical stock", async () => {
    await rollbackTransaction(async (client) => {
      await callOperation(client, "inventory", "reserve", randomUUID(), {
        container: "BIN-001",
        order: "JO-2026-184",
        reserved_weight: 30,
      });
      await expect(
        callOperation(client, "inventory", "reserve", randomUUID(), {
          container: "BIN-001",
          order: "JO-2026-184",
          reserved_weight: 9,
        }),
      ).rejects.toThrow(/Insufficient unreserved container stock|duplicate key/i);
      await client.query("rollback");
    });
  });

  it("repacks partial source stock without losing batch traceability", async () => {
    await rollbackTransaction(async (client) => {
      const operationKey = randomUUID();
      const result = await callOperation(
        client,
        "inventory",
        "repack",
        operationKey,
        {
          container: "BIN-031",
          bay: "03",
          box_weights: [
            { container_id: `BOX-A-${operationKey.slice(0, 6)}`, weight_kg: 4 },
            { container_id: `BOX-B-${operationKey.slice(0, 6)}`, weight_kg: 6 },
          ],
          reason: "Integration test repack",
        },
      );
      expect(result.id).toBeTruthy();

      const balances = await client.query<{
        source_kg: string;
        boxes: number;
        batch_matches: boolean;
        source_links: boolean;
      }>(
        `select
          (select current_weight_kg from inventory_containers where container_id = 'BIN-031') source_kg,
          count(*)::int boxes,
          bool_and(ic.batch_id = source.batch_id) batch_matches,
          bool_and(ic.original_container_id = source.id) source_links
         from inventory_containers ic
         join inventory_containers source on source.container_id = 'BIN-031'
         where ic.original_container_id = source.id
         group by source.id, source.current_weight_kg, source.batch_id`,
      );
      expect(balances.rows[0]).toMatchObject({
        source_kg: "310.000",
        boxes: 2,
        batch_matches: true,
        source_links: true,
      });
    });
  });

  it("records multiple containers in one production transaction", async () => {
    await rollbackTransaction(
      async (client) => {
        await callOperation(client, "production", "record", randomUUID(), {
          session: "PS-184-MORNING",
          packed: 40,
          boxes: 4,
          pallets: 1,
          containers: [
            {
              container: "BIN-001",
              packed_kg: 35,
              waste_kg: 3,
              remaining_kg: 0,
              waste_category: "Spillage",
            },
            {
              container: "BOX-101",
              packed_kg: 5,
              waste_kg: 0,
              remaining_kg: 0,
            },
          ],
          notes: "Multi-container integration output",
        });

        const result = await client.query<{
          packed_kg: string;
          waste_kg: string;
          bin_weight: string;
          box_weight: string;
          usage_count: number;
        }>(
          `select
            ps.packed_kg, ps.waste_kg,
            (select current_weight_kg from inventory_containers where container_id = 'BIN-001') bin_weight,
            (select current_weight_kg from inventory_containers where container_id = 'BOX-101') box_weight,
            (
              select count(*)::int
              from production_container_usages pcu
              join production_records pr on pr.id = pcu.production_record_id
              where pr.production_session_id = ps.id
            ) usage_count
           from production_sessions ps
           where ps.session_number = 'PS-184-MORNING'`,
        );
        expect(result.rows[0]).toMatchObject({
          packed_kg: "760.000",
          waste_kg: "11.500",
          bin_weight: "0.000",
          box_weight: "0.000",
          usage_count: 2,
        });
      },
      "m.taylor@pms.local",
    );
  });

  it("rejects a production container with a different product", async () => {
    await rollbackTransaction(
      async (client) => {
        await expect(
          callOperation(client, "production", "record", randomUUID(), {
            session: "PS-184-MORNING",
            packed: 1,
            boxes: 1,
            pallets: 0,
            container: "BIN-008",
            remaining: 179,
          }),
        ).rejects.toThrow(/product does not match/i);
      },
      "m.taylor@pms.local",
    );
  });

  it("rejects an empty container during production output", async () => {
    await rollbackTransaction(
      async (client) => {
        await client.query(
          `update inventory_containers
           set current_weight_kg = 0, status = 'EMPTY'
           where container_id = 'BOX-101'`,
        );
        await expect(
          callOperation(client, "production", "record", randomUUID(), {
            session: "PS-184-MORNING",
            packed: 1,
            boxes: 1,
            pallets: 0,
            container: "BOX-101",
            remaining: 0,
          }),
        ).rejects.toThrow(/not available/i);
      },
      "m.taylor@pms.local",
    );
  });

  it("enforces role checks and RLS for production and stock updates", async () => {
    await rollbackTransaction(
      async (client) => {
        await client.query("savepoint unauthorized_role");
        await expect(
          callOperation(client, "quality-control", "handover", randomUUID(), {
            reference: "PS-184-MORNING",
          }),
        ).rejects.toThrow(/QC or administrator role required|does not own/i);
        await client.query("rollback to savepoint unauthorized_role");

        await client.query("set role authenticated");
        await client.query("savepoint unauthorized_write");
        await expect(
          client.query(
            "update inventory_containers set current_weight_kg = 1 where container_id = 'BIN-001'",
          ),
        ).rejects.toThrow(/permission denied/i);
        await client.query("rollback to savepoint unauthorized_write");

        const metrics = await client.query("select packed_today_kg from dashboard_metrics");
        expect(metrics.rows).toHaveLength(1);

        await client.query("savepoint unauthorized_profile");
        await expect(
          client.query(
            "update profiles set active = false where id = (select auth.uid())",
          ),
        ).rejects.toThrow(/permission denied|row-level security/i);
        await client.query("rollback to savepoint unauthorized_profile");
      },
      "s.morgan@pms.local",
    );
  });

  it("requires packaging availability before order release", async () => {
    await rollbackTransaction(async (client) => {
      const suffix = randomUUID().slice(0, 8);
      await callOperation(client, "job-orders", "create", randomUUID(), {
        order: `JO-PKG-${suffix}`,
        product: "Beef Tendons",
        required_weight: 1,
        priority: "Normal",
        weight_per_box: 1,
        boxes_per_pallet: 10,
        packaging: [
          { sku: "PKG-CRT-10", quantity: 1000, mandatory: true },
        ],
      });
      await expect(
        callOperation(client, "job-orders", "release", randomUUID(), {
          order: `JO-PKG-${suffix}`,
        }),
      ).rejects.toThrow(/packaging stock is not available/i);
      await client.query("rollback");
    });
  });

  it("keeps an order in progress after handover until final QC", async () => {
    await rollbackTransaction(async (client) => {
      const suffix = randomUUID().slice(0, 8);
      const order = `JO-FINAL-${suffix}`;
      await callOperation(client, "job-orders", "create", randomUUID(), {
        order,
        product: "Beef Tendons",
        required_weight: 5,
        priority: "Normal",
        weight_per_box: 5,
        boxes_per_pallet: 10,
        packaging: [],
      });
      await callOperation(client, "job-orders", "release", randomUUID(), { order });
      const started = await callOperation(client, "production", "start", randomUUID(), {
        order,
        shift: "Morning",
      });
      const session = await client.query<{ session_number: string }>(
        "select session_number from production_sessions where id = $1",
        [started.id],
      );
      await callOperation(client, "production", "record", randomUUID(), {
        session: session.rows[0].session_number,
        packed: 5,
        boxes: 1,
        pallets: 0,
        containers: [
          {
            container: "BOX-101",
            packed_kg: 5,
            waste_kg: 0,
            remaining_kg: 0,
          },
        ],
      });
      await callOperation(client, "quality-control", "handover", randomUUID(), {
        reference: session.rows[0].session_number,
      });
      const pending = await client.query<{ status: string }>(
        "select status from job_orders where order_number = $1",
        [order],
      );
      expect(pending.rows[0].status).toBe("QC_PENDING");

      await callOperation(client, "quality-control", "final", randomUUID(), {
        reference: order,
        inspection_result: "PASS",
        remaining_accounted: true,
      });
      const completed = await client.query<{ status: string }>(
        "select status from job_orders where order_number = $1",
        [order],
      );
      expect(completed.rows[0].status).toBe("COMPLETED");
    });
  });

  it("records and reviews unexplained variance separately from waste", async () => {
    await rollbackTransaction(async (client) => {
      const result = await callOperation(client, "production", "record", randomUUID(), {
        session: "PS-184-MORNING",
        packed: 5,
        boxes: 1,
        pallets: 0,
        containers: [
          {
            container: "BIN-001",
            packed_kg: 5,
            waste_kg: 0,
            remaining_kg: 32,
            variance_explanation: "Scale drift identified during independent check",
          },
        ],
      });
      const variance = await client.query<{
        id: string;
        unexplained_variance_kg: string;
        approval_status: string;
      }>(
        `select id, unexplained_variance_kg, approval_status
         from production_variances
         where production_session_id = (
           select id from production_sessions where session_number = 'PS-184-MORNING'
         )
         order by created_at desc limit 1`,
      );
      expect(result.id).toBeTruthy();
      expect(variance.rows[0]).toMatchObject({
        unexplained_variance_kg: "1.000",
        approval_status: "PENDING",
      });
      await callOperation(client, "quality-control", "review-variance", randomUUID(), {
        variance_id: variance.rows[0].id,
        decision: "APPROVED",
        notes: "Scale calibration documented",
      });
      const reviewed = await client.query<{ approval_status: string }>(
        "select approval_status from production_variances where id = $1",
        [variance.rows[0].id],
      );
      expect(reviewed.rows[0].approval_status).toBe("APPROVED");
    });
  });

  it("issues packaging and updates master data through audited actions", async () => {
    await rollbackTransaction(async (client) => {
      await callOperation(client, "packaging", "issue", randomUUID(), {
        sku: "PKG-CRT-10",
        quantity: 5,
        reason: "Issued to packing line",
      });
      const issued = await client.query<{ quantity: string }>(
        `select pi.quantity
         from packaging_inventory pi
         join packaging_materials pm on pm.id = pi.material_id
         where pm.sku = 'PKG-CRT-10'`,
      );
      expect(issued.rows[0].quantity).toBe("835.000");

      const product = await client.query<{ id: string }>(
        "select id from products where product_code = 'BT'",
      );
      await callOperation(client, "master-data", "update", randomUUID(), {
        entity: "product",
        record_id: product.rows[0].id,
        values: { notes: "Updated by integration test" },
      });
      const updated = await client.query<{ notes: string }>(
        "select notes from products where id = $1",
        [product.rows[0].id],
      );
      expect(updated.rows[0].notes).toBe("Updated by integration test");
    });
  });

  it("exports dedicated inventory and production reports", async () => {
    await rollbackTransaction(async (client) => {
      const inventory = await client.query<{ rows: number }>(
        `select count(*)::int rows
         from export_operational_report('inventory-movements', null, null, null)`,
      );
      const production = await client.query<{ rows: number }>(
        `select count(*)::int rows
         from export_operational_report('production-daily', null, null, null)`,
      );
      expect(inventory.rows[0].rows).toBeGreaterThanOrEqual(0);
      expect(production.rows[0].rows).toBeGreaterThanOrEqual(1);
    });
  });

  it("provides dashboard job readiness and shift production detail", async () => {
    await rollbackTransaction(async (client) => {
      const order = await client.query<{
        qc_name: string | null;
        product_ready: boolean;
        packaging_status: string;
        shift_summary: Array<{ name: string; packedKg: number; qcOperators: string[] }>;
      }>(
        `select qc_name, product_ready, packaging_status, shift_summary
         from job_order_dashboard
         where order_number = 'JO-2026-184'`,
      );
      expect(order.rows[0].qc_name).toBe("M. Taylor");
      expect(typeof order.rows[0].product_ready).toBe("boolean");
      expect(["READY", "SHORTAGE", "NOT_CONFIGURED"]).toContain(
        order.rows[0].packaging_status,
      );
      expect(order.rows[0].shift_summary[0]).toMatchObject({
        name: "Morning",
        packedKg: 720,
        qcOperators: ["M. Taylor"],
      });

      const trend = await client.query<{
        rows: number;
        shifts: number;
      }>(
        `select
          count(distinct production_date)::int rows,
          count(distinct shift_id)::int shifts
         from production_shift_trend`,
      );
      expect(trend.rows[0]).toEqual({ rows: 7, shifts: 3 });
    });
  });

  it("lets administrators edit and assign a job order", async () => {
    await rollbackTransaction(async (client) => {
      await callOperation(client, "job-orders", "edit", randomUUID(), {
        order: "JO-2026-184",
        customer: "Updated integration customer",
        product: "Beef Tendons",
        required_weight: 1000,
        priority: "High",
        planned_start_at: new Date().toISOString(),
        due_at: new Date(Date.now() + 86400000).toISOString(),
        weight_per_box: 10,
        boxes_per_pallet: 32,
        instructions: "Updated instructions",
        notes: "Edited by integration test",
      });
      await callOperation(client, "job-orders", "assign", randomUUID(), {
        order: "JO-2026-184",
        qc_email: "m.taylor@pms.local",
        shift: "Afternoon",
      });
      const result = await client.query<{
        customer: string;
        priority: string;
        qc_email: string;
        shift: string;
      }>(
        `select jo.customer, jo.priority, p.email qc_email, s.name shift
         from job_orders jo
         join job_order_assignments joa on joa.job_order_id = jo.id
         join profiles p on p.id = joa.qc_user_id
         join shifts s on s.id = joa.shift_id
         where jo.order_number = 'JO-2026-184'`,
      );
      expect(result.rows[0]).toEqual({
        customer: "Updated integration customer",
        priority: "HIGH",
        qc_email: "m.taylor@pms.local",
        shift: "Afternoon",
      });
    });
  });

  it("keeps dashboard, warehouse, inventory and production totals consistent", async () => {
    await rollbackTransaction(async (client) => {
      const result = await client.query<{
        dashboard_active_orders: number;
        listed_active_orders: number;
        snapshot_available_kg: string;
        bay_available_kg: string;
        dashboard_packed_today: string;
        session_packed_today: string;
      }>(
        `select
          (select active_orders from dashboard_metrics) dashboard_active_orders,
          (select count(*) from job_order_dashboard
           where status not in ('Completed', 'Cancelled'))::int listed_active_orders,
          (select available_weight_kg from operations_inventory_snapshot) snapshot_available_kg,
          (select sum(available_kg) from warehouse_bay_dashboard) bay_available_kg,
          (select packed_today_kg from dashboard_metrics) dashboard_packed_today,
          (
            select coalesce(sum(ps.packed_kg), 0)
            from production_sessions ps
            where ps.production_date = (
              timezone(
                coalesce((
                  select value ->> 'value'
                  from application_settings
                  where key = 'timezone'
                ), 'Pacific/Auckland'),
                now()
              )
            )::date
          ) session_packed_today`,
      );
      const totals = result.rows[0];
      expect(Number(totals.dashboard_active_orders)).toBe(
        totals.listed_active_orders,
      );
      expect(totals.snapshot_available_kg).toBe(totals.bay_available_kg);
      expect(totals.dashboard_packed_today).toBe(totals.session_packed_today);
    });
  });

  it("reconciles inventory and packaging reservations at final QC", async () => {
    await rollbackTransaction(async (client) => {
      const suffix = randomUUID().slice(0, 8);
      const order = `JO-RECON-${suffix}`;
      const packagingBefore = await client.query<{ quantity: string }>(
        `select quantity from packaging_inventory
         where material_id = (
           select id from packaging_materials where sku = 'PKG-CRT-10'
         )`,
      );
      await callOperation(client, "job-orders", "create", randomUUID(), {
        order,
        product: "Beef Tendons",
        required_weight: 5,
        priority: "Normal",
        weight_per_box: 5,
        boxes_per_pallet: 10,
        packaging: [
          { sku: "PKG-CRT-10", quantity: 1, mandatory: true },
        ],
      });
      await callOperation(client, "job-orders", "release", randomUUID(), { order });
      const started = await callOperation(client, "production", "start", randomUUID(), {
        order,
        shift: "Morning",
      });
      const session = await client.query<{ session_number: string }>(
        "select session_number from production_sessions where id = $1",
        [started.id],
      );
      const reservedContainer = await client.query<{ container_id: string }>(
        `select ic.container_id
         from inventory_reservations ir
         join inventory_containers ic on ic.id = ir.container_id
         join job_orders jo on jo.id = ir.job_order_id
         where jo.order_number = $1 and ir.released_at is null and ir.consumed_at is null
         order by ir.quantity_kg desc limit 1`,
        [order],
      );
      await callOperation(client, "production", "record", randomUUID(), {
        session: session.rows[0].session_number,
        packed: 5,
        boxes: 1,
        pallets: 0,
        containers: [{
          container: reservedContainer.rows[0].container_id,
          packed_kg: 5,
          waste_kg: 0,
          remaining_kg: Number(
            (
              await client.query<{ current_weight_kg: string }>(
                "select current_weight_kg from inventory_containers where container_id = $1",
                [reservedContainer.rows[0].container_id],
              )
            ).rows[0].current_weight_kg,
          ) - 5,
        }],
      });
      await callOperation(client, "quality-control", "handover", randomUUID(), {
        reference: session.rows[0].session_number,
      });
      await callOperation(client, "quality-control", "final", randomUUID(), {
        reference: order,
        inspection_result: "PASS",
        remaining_accounted: true,
      });

      const reconciled = await client.query<{
        open_raw: number;
        consumed_packaging: number;
        packaging_quantity: string;
      }>(
        `select
          (select count(*)::int
           from inventory_reservations ir
           join job_orders jo on jo.id = ir.job_order_id
           where jo.order_number = $1
             and ir.released_at is null and ir.consumed_at is null) open_raw,
          (select count(*)::int
           from packaging_reservations pr
           join job_orders jo on jo.id = pr.job_order_id
           where jo.order_number = $1 and pr.consumed_at is not null) consumed_packaging,
          (select quantity
           from packaging_inventory
           where material_id = (
             select id from packaging_materials where sku = 'PKG-CRT-10'
           )) packaging_quantity`,
        [order],
      );
      expect(reconciled.rows[0].open_raw).toBe(0);
      expect(reconciled.rows[0].consumed_packaging).toBe(1);
      expect(Number(reconciled.rows[0].packaging_quantity)).toBe(
        Number(packagingBefore.rows[0].quantity) - 1,
      );
    });
  });

  it("supports the warehouse move and simple production record UI payloads", async () => {
    await rollbackTransaction(async (client) => {
      const before = await client.query<{ bay_id: string }>(
        "select bay_id from inventory_containers where container_id = 'BOX-101'",
      );
      await callOperation(client, "warehouse", "move", randomUUID(), {
        container: "BOX-101",
        bay: "01",
        reason: "Integration warehouse move",
      });
      const moved = await client.query<{ bay_number: string }>(
        `select wb.bay_number
         from inventory_containers ic
         join warehouse_bays wb on wb.id = ic.bay_id
         where ic.container_id = 'BOX-101'`,
      );
      expect(moved.rows[0].bay_number).toBe("01");
      expect(before.rows[0].bay_id).toBeTruthy();

      const container = await client.query<{ current_weight_kg: string }>(
        "select current_weight_kg from inventory_containers where container_id = 'BOX-101'",
      );
      await callOperation(client, "production", "record", randomUUID(), {
        session: "PS-184-MORNING",
        container: "BOX-101",
        packed: 1,
        boxes: 0,
        pallets: 0,
        waste: 0,
        waste_category: "Spillage",
        waste_explanation: "",
        remaining: Number(container.rows[0].current_weight_kg) - 1,
        variance_explanation: "",
        notes: "Simple UI payload",
      });
      const production = await client.query<{ packed_kg: string; remaining: string }>(
        `select ps.packed_kg,
          (select current_weight_kg from inventory_containers where container_id = 'BOX-101') remaining
         from production_sessions ps
         where ps.session_number = 'PS-184-MORNING'`,
      );
      expect(production.rows[0].packed_kg).toBe("721.000");
      expect(Number(production.rows[0].remaining)).toBe(
        Number(container.rows[0].current_weight_kg) - 1,
      );
    });
  });

  it("blocks final QC until handover and variance review are complete", async () => {
    await rollbackTransaction(async (client) => {
      await client.query(
        "update job_orders set status = 'QC_PENDING' where order_number = 'JO-2026-184'",
      );
      const eligibility = await client.query<{
        eligible: boolean;
        blocking_reason: string;
      }>(
        `select eligible, blocking_reason
         from final_qc_eligibility
         where order_number = 'JO-2026-184'`,
      );
      expect(eligibility.rows[0]).toEqual({
        eligible: false,
        blocking_reason: "Shift handover is required",
      });
      const job = await client.query<{ id: string }>(
        "select id from job_orders where order_number = 'JO-2026-184'",
      );
      await expect(
        client.query(
          "select complete_job_order_after_qc($1, 'PASS', true, 'test', $2)",
          [job.rows[0].id, randomUUID()],
        ),
      ).rejects.toThrow(/Shift handover is required/);
    });
  });

  it("records QC corrections without overwriting signed records", async () => {
    await rollbackTransaction(async (client) => {
      await callOperation(client, "quality-control", "handover", randomUUID(), {
        reference: "PS-184-MORNING",
        notes: "Integration handover",
      });
      const signed = await client.query<{ session_number: string; signed_at: Date }>(
        `select ps.session_number, q.signed_at
         from production_sessions ps
         join qc_shift_signoffs q on q.production_session_id = ps.id
         order by q.signed_at desc
         limit 1`,
      );
      expect(signed.rows[0]).toBeTruthy();
      const before = signed.rows[0].signed_at.toISOString();
      const result = await callOperation(
        client,
        "quality-control",
        "correct",
        randomUUID(),
        {
          correction_type: "SHIFT_HANDOVER",
          reference: signed.rows[0].session_number,
          notes: "Corrected pallet count after warehouse recount",
        },
      );
      const after = await client.query<{
        signed_at: Date;
        correction_count: number;
        notes: string;
      }>(
        `select q.signed_at,
          (select count(*)::int
           from qc_record_corrections c
           where c.production_session_id = ps.id) correction_count,
          c.correction_notes notes
         from production_sessions ps
         join qc_shift_signoffs q on q.production_session_id = ps.id
         join qc_record_corrections c on c.id = $1
         where ps.session_number = $2`,
        [result.id, signed.rows[0].session_number],
      );
      expect(after.rows[0].signed_at.toISOString()).toBe(before);
      expect(after.rows[0].correction_count).toBe(1);
      expect(after.rows[0].notes).toContain("warehouse recount");
    });
  });

  it("imports inventory rows atomically and rejects the whole batch on error", async () => {
    await rollbackTransaction(async (client) => {
      const suffix = randomUUID().slice(0, 8);
      await client.query("savepoint bulk_import_test");
      await expect(
        client.query(
          "select bulk_import_operational_rows('inventory', $1::jsonb, $2) result",
          [
            JSON.stringify([
              {
                container: `BULK-${suffix}-1`,
                product: "Beef Tendons",
                batch: `LOT-BULK-${suffix}`,
                bay: "01",
                container_type: "BIN",
                weight: 10,
              },
              {
                container: `BULK-${suffix}-2`,
                product: "Missing Product",
                batch: `LOT-BULK-${suffix}`,
                bay: "01",
                container_type: "BIN",
                weight: 10,
              },
            ]),
            randomUUID(),
          ],
        ),
      ).rejects.toThrow(/Import row 2 failed/);
      await client.query("rollback to savepoint bulk_import_test");
    });
  });
});

async function rollbackTransaction(
  operation: (client: PoolClient) => Promise<void>,
  email = "admin@pms.local",
) {
  if (!pool) throw new Error("PMS_TEST_DATABASE_URL is not configured.");
  const client = await pool.connect();
  try {
    await client.query("begin");
    await setOperationUser(client, email);
    await operation(client);
  } finally {
    await client.query("rollback").catch(() => undefined);
    await client.query("reset role").catch(() => undefined);
    client.release();
  }
}

async function setOperationUser(client: PoolClient, email: string) {
  const user = await client.query<{ id: string }>(
    `select p.id
     from profiles p
     left join user_roles ur on ur.user_id = p.id
     left join roles r on r.id = ur.role_id
     where p.active and (
       lower(p.email) = lower($1)
       or ($1 = 'admin@pms.local' and r.code = 'ADMIN')
     )
     order by case when lower(p.email) = lower($1) then 0 else 1 end
     limit 1`,
    [email],
  );
  if (!user.rows[0]) throw new Error(`Test user ${email} was not found.`);
  await client.query("select set_config('app.current_user_id', $1, true)", [
    user.rows[0].id,
  ]);
}

async function callOperation(
  client: PoolClient,
  section: string,
  action: string,
  operationKey: string,
  payload: Record<string, unknown>,
) {
  const result = await client.query<{ result: Record<string, unknown> }>(
    `select execute_operational_action($1, $2, $3::jsonb, $4) result`,
    [section, action, JSON.stringify(payload), operationKey],
  );
  return result.rows[0].result;
}

async function callReceiveStock(
  client: PoolClient,
  payload: Record<string, unknown>,
  operationKey: string,
) {
  const result = await client.query<{ result: Record<string, unknown> }>(
    "select receive_inventory_stock($1::jsonb, $2) result",
    [JSON.stringify(payload), operationKey],
  );
  return result.rows[0].result;
}
