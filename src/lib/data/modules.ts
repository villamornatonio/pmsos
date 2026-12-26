import { isLocalDatabaseConfigured, query } from "@/lib/db";
import { moduleCatalog, type ModuleConfig } from "@/lib/module-catalog";
import {
  createSupabaseServerClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import { redirect } from "next/navigation";

const modulePageSize = 25;

export interface ModuleDataFilters {
  search?: string;
  filter?: string;
}

export async function getModuleData(
  section: string,
  page = 1,
  filters: ModuleDataFilters = {},
): Promise<ModuleConfig | null> {
  const normalizedFilters = normalizeModuleFilters(section, filters);
  const normalizedPage = Math.max(1, Math.floor(page));
  const offset = (normalizedPage - 1) * modulePageSize;
  const base = moduleCatalog[section];
  if (!base) return null;
  if (!isLocalDatabaseConfigured()) {
    if (!isSupabaseConfigured()) return { ...base, dataSource: "demo" };
    const supabase = await createSupabaseServerClient();
    if (!supabase) return { ...base, dataSource: "demo" };
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) redirect("/login");
    try {
      return {
        ...(await loadSupabaseModule(
          supabase,
          section,
          base,
          normalizedPage,
          offset,
          filters,
        )),
        dataSource: "supabase",
      };
    } catch (error) {
      console.error(`Unable to load ${section} from Supabase:`, error);
      return { ...base, dataSource: "demo" };
    }
  }

  try {
    let config: ModuleConfig;
    switch (section) {
      case "job-orders":
        config = await loadJobOrders(base, normalizedPage, offset);
        break;
      case "production":
        config = await loadProduction(base, normalizedPage, offset);
        break;
      case "warehouse":
        config = await loadWarehouse(base, normalizedPage, offset);
        break;
      case "inventory":
        config = await loadInventory(base, normalizedPage, offset);
        break;
      case "packaging":
        config = await loadPackaging(base, normalizedPage, offset);
        break;
      case "quality-control":
        config = await loadQualityControl(
          base,
          normalizedPage,
          offset,
          normalizedFilters,
        );
        break;
      case "reports":
        config = await loadReports(base, normalizedPage, filters);
        break;
      case "users":
        config = await loadUsers(base, normalizedPage, offset);
        break;
      case "settings":
        config = await loadSettings(base, normalizedPage, offset, filters);
        break;
      default:
        return { ...base, dataSource: "demo" };
    }
    return { ...config, dataSource: "postgres" };
  } catch (error) {
    console.error(`Unable to load ${section} from Postgres:`, error);
    return { ...base, dataSource: "demo" };
  }
}

type Supabase = NonNullable<
  Awaited<ReturnType<typeof createSupabaseServerClient>>
>;

    async function loadSupabaseModule(
      supabase: Supabase,
      section: string,
      base: ModuleConfig,
      page: number,
      offset: number,
      filters: ModuleDataFilters,
    ): Promise<ModuleConfig> {
      if (section === "job-orders") {
        const [result, ready, qc] = await Promise.all([
          supabasePage<{
          order_number: string;
          product_name: string;
          qc_name: string | null;
          current_shift: string | null;
          required_kg: string;
          progress: string;
          priority: string;
          status: string;
          }>(supabase, "job_order_dashboard", "*", offset, "priority_rank"),
          supabase
            .from("job_order_dashboard")
            .select("*", { count: "exact", head: true })
            .eq("status", "Ready For Production"),
          supabase
            .from("job_order_dashboard")
            .select("*", { count: "exact", head: true })
            .eq("status", "Qc Pending"),
        ]);
        if (ready.error) throw ready.error;
        if (qc.error) throw qc.error;
        const rows = result.rows;
        const counts = {
          active: result.total,
          ready: ready.count ?? 0,
          qc: qc.count ?? 0,
        };
        return {
          ...base,
          metrics: metrics(base, [
            [counts.active, "Open production work"],
            [counts.ready, "Stock release required"],
            [counts.qc, "Final sign-off"],
            [result.total, "Live managed orders"],
          ]),
          rows: rows.map((row) => [
            row.order_number,
            row.product_name,
            `${row.qc_name ?? "Unassigned"}${row.current_shift ? ` · ${row.current_shift}` : ""}`,
            `${number(row.required_kg)} kg`,
            `${number(row.progress)}%`,
            row.priority,
            row.status.replace(/\bQc\b/, "QC"),
          ]),
          pagination: pagination(page, result.total),
        };
      }

      if (section === "production") {
        const [result, open, metricsRow] = await Promise.all([
          supabasePage<{
            session_number: string;
            packed_kg: string;
            status: string;
            boxes_completed: number;
            pallets_completed: number;
            job_orders: { order_number: string } | null;
            shifts: { name: string } | null;
            profiles: { full_name: string } | null;
          }>(
            supabase,
            "production_sessions",
            "session_number,packed_kg,status,boxes_completed,pallets_completed,job_orders(order_number),shifts(name),profiles(full_name)",
            offset,
            "started_at",
            false,
          ),
          supabase
            .from("production_sessions")
            .select("*", { count: "exact", head: true })
            .eq("status", "OPEN"),
          supabase.from("dashboard_metrics").select("*").single(),
        ]);
        if (open.error) throw open.error;
        if (metricsRow.error) throw metricsRow.error;
        const rows = result.rows;
        return {
          ...base,
          metrics: metrics(base, [
            [`${number(metricsRow.data.packed_today_kg)} kg`, "Packed today"],
            [metricsRow.data.boxes_today, "Boxes completed today"],
            [metricsRow.data.pallets_today, "Pallets completed today"],
            [open.count ?? 0, "Open shift sessions"],
          ]),
          rows: rows.map((row) => [
            row.session_number,
            row.job_orders?.order_number ?? "Unknown",
            row.shifts?.name ?? "Unassigned",
            row.profiles?.full_name ?? "Unassigned",
            `${number(row.packed_kg)} kg`,
            titleCase(row.status),
          ]),
          pagination: pagination(page, result.total),
        };
      }

      if (section === "warehouse") {
        const [result, inventory] = await Promise.all([
          supabasePage<{
            container_id: string;
            current_weight_kg: string;
            status: string;
            products: { name: string } | null;
            processing_batches: { batch_number: string } | null;
            warehouse_bays: { name: string } | null;
            container_types: { name: string } | null;
          }>(
            supabase,
            "inventory_containers",
            "container_id,current_weight_kg,status,products(name),processing_batches(batch_number),warehouse_bays(name),container_types(name)",
            offset,
            "container_id",
          ),
          supabase
            .from("operations_inventory_snapshot")
            .select("*")
            .single(),
        ]);
        if (inventory.error) throw inventory.error;
        const rows = result.rows;
        return {
          ...base,
          metrics: metrics(base, [
            [`${number(inventory.data.available_weight_kg)} kg`, "Across active bays"],
            [inventory.data.active_containers, "Active physical containers"],
            [inventory.data.quarantined_containers, "Quarantine or relocation"],
            [inventory.data.empty_containers, "Retained for traceability"],
          ]),
          rows: rows.map((row) => [
            row.container_id,
            row.products?.name ?? "Unknown",
            row.processing_batches?.batch_number ?? "Unknown",
            row.warehouse_bays?.name ?? "Unassigned",
            row.container_types?.name ?? "Unknown",
            `${number(row.current_weight_kg)} kg`,
            titleCase(row.status),
          ]),
          pagination: pagination(page, result.total),
        };
      }

      if (section === "inventory") {
        const [result, reservations, inventory] = await Promise.all([
          supabasePage<{
            container_id: string;
            current_weight_kg: string;
            status: string;
            products: { name: string } | null;
            processing_batches: { batch_number: string } | null;
            warehouse_bays: { name: string } | null;
            container_types: { name: string } | null;
          }>(
            supabase,
            "inventory_containers",
            "container_id,current_weight_kg,status,products(name),processing_batches(batch_number),warehouse_bays(name),container_types(name)",
            offset,
            "created_at",
            false,
          ),
          supabaseRows<{ quantity_kg: string; consumed_kg: string; released_at: string | null; consumed_at: string | null }>(
            supabase,
            "inventory_reservations",
            "quantity_kg,consumed_kg,released_at,consumed_at",
          ),
          supabase
            .from("operations_inventory_snapshot")
            .select("*")
            .single(),
        ]);
        const rows = result.rows;
        if (inventory.error) throw inventory.error;
        const reserved = reservations
          .filter((row) => !row.released_at && !row.consumed_at)
          .reduce(
            (total, row) =>
              total + Number(row.quantity_kg) - Number(row.consumed_kg),
            0,
          );
        return {
          ...base,
          metrics: metrics(base, [
            [`${number(inventory.data.available_weight_kg)} kg`, "Available, excluding quarantined"],
            [`${number(reserved)} kg`, "Reserved for orders"],
            [inventory.data.partial_containers, "Partially used containers"],
            [inventory.data.quarantined_containers, "Quarantined discrepancies"],
          ]),
          rows: rows.map((row) => [
            row.container_id,
            row.products?.name ?? "Unknown",
            row.processing_batches?.batch_number ?? "Unknown",
            row.warehouse_bays?.name ?? "Unassigned",
            row.container_types?.name ?? "Unknown",
            `${number(row.current_weight_kg)} kg`,
            titleCase(row.status),
          ]),
          pagination: pagination(page, result.total),
        };
      }

      if (section === "packaging") {
        const [materials, requirements] = await Promise.all([
          supabaseRows<{
            id: string;
            sku: string;
            name: string;
            minimum_stock: string;
            packaging_inventory: { quantity: string } | null;
          }>(
            supabase,
            "packaging_materials",
            "id,sku,name,minimum_stock,packaging_inventory(quantity)",
          ),
          supabaseRows<{ material_id: string; required_quantity: string }>(
            supabase,
            "job_order_packaging",
            "material_id,required_quantity",
          ),
        ]);
        const rows = materials.map((material) => {
          const available = Number(material.packaging_inventory?.quantity ?? 0);
          const reserved = requirements
            .filter((item) => item.material_id === material.id)
            .reduce((total, item) => total + Number(item.required_quantity), 0);
          return { ...material, available, reserved };
        });
        return {
          ...base,
          metrics: metrics(base, [
            [rows.length, "Configured materials"],
            [rows.filter((row) => row.available < Number(row.minimum_stock)).length, "Below minimum"],
            [sum(rows, (row) => row.reserved), "Units required by orders"],
            [rows.filter((row) => row.available === 0).length, "Out of stock"],
          ]),
          rows: rows.map((row) => [
            row.sku,
            row.name,
            number(row.available),
            number(row.minimum_stock),
            number(row.reserved),
            row.available < Number(row.minimum_stock) ? "Low Stock" : "Healthy",
          ]),
        };
      }

      if (section === "quality-control") {
        const [result, variances] = await Promise.all([
          supabasePage<{
            session_number: string;
            packed_kg: string;
            unexplained_variance_kg: string;
            status: string;
            job_orders: { order_number: string } | null;
            shifts: { name: string } | null;
            profiles: { full_name: string } | null;
            qc_shift_signoffs: Array<{ id: string }> | null;
            qc_record_corrections: Array<{ id: string }> | null;
          }>(
            supabase,
            "production_sessions",
            "session_number,packed_kg,unexplained_variance_kg,status,job_orders(order_number),shifts(name),profiles(full_name),qc_shift_signoffs(id),qc_record_corrections(id)",
            offset,
            "production_date",
            false,
          ),
          supabaseRows<{ approval_status: string }>(
            supabase,
            "production_variances",
            "approval_status",
          ),
        ]);
        const sessions = result.rows;
        return {
          ...base,
          metrics: metrics(base, [
            [sessions.filter((row) => row.status === "HANDOVER_SUBMITTED").length, "Shift inspections"],
            [sessions.filter((row) => row.status === "OPEN").length, "Open shift records"],
            [variances.filter((row) => row.approval_status === "PENDING").length, "Variance reviews"],
            [sessions.filter((row) => row.qc_shift_signoffs?.length).length, "Signed records"],
          ]),
          rows: sessions.map((row) => [
            row.session_number,
            row.job_orders?.order_number ?? "Unknown",
            row.shifts?.name ?? "Unassigned",
            `${number(row.packed_kg)} kg`,
            `${number(row.unexplained_variance_kg)} kg`,
            row.profiles?.full_name ?? "Unassigned",
            row.qc_shift_signoffs?.length ? "Signed" : "Review",
            String(row.qc_record_corrections?.length ?? 0),
          ]),
          pagination: pagination(page, result.total),
        };
      }

      if (section === "reports") {
        const [movements, sessions, variances, packaging] = await Promise.all([
          supabaseCount(supabase, "inventory_movements"),
          supabaseCount(supabase, "production_sessions"),
          supabaseCount(supabase, "production_variances"),
          supabaseCount(supabase, "packaging_movements"),
        ]);
        const reportRows = [
          ["Inventory ledger", "Inventory", "All time", String(movements), "Live", "Operations team"],
          ["Production sessions", "Production", "All time", String(sessions), "Live", "Operations team"],
          ["Weight variances", "Quality control", "All time", String(variances), "Live", "Operations team"],
          ["Packaging ledger", "Packaging", "All time", String(packaging), "Live", "Operations team"],
        ];
        const filteredRows = serverFilterRows(
          reportRows,
          filters,
          1,
        );
        return {
          ...base,
          metrics: metrics(base, [
            [movements, "Inventory ledger rows"],
            [sessions, "Production sessions"],
            [variances, "Variance records"],
            [packaging, "Packaging movements"],
          ]),
          rows: filteredRows.slice(offset, offset + modulePageSize),
          pagination: pagination(page, filteredRows.length),
          query: normalizedFilters(filters),
        };
      }

      if (section === "users") {
        const result = await supabasePage<{
          full_name: string;
          email: string;
          id: string;
          active: boolean;
          user_roles: Array<{ roles: { code: string } | null }> | null;
        }>(
          supabase,
          "profiles",
          "id,full_name,email,active,user_roles(roles(code))",
          offset,
          "created_at",
        );
        const rows = result.rows;
        const roles = (row: (typeof rows)[number]) =>
          row.user_roles?.map((assignment) => assignment.roles?.code).filter(Boolean).join(", ");
        return {
          ...base,
          metrics: metrics(base, [
            [rows.filter((row) => row.active).length, "Active users"],
            [rows.filter((row) => roles(row)?.includes("ADMIN")).length, "Administrators"],
            [rows.filter((row) => roles(row)?.includes("QC")).length, "QC personnel"],
            [rows.filter((row) => !row.active).length, "Inactive accounts"],
          ]),
          rows: rows.map((row) => [
            row.id,
            row.full_name,
            roles(row) ?? "UNASSIGNED",
            "All",
            row.active ? "Active" : "Inactive",
            "Database-backed",
            row.email,
          ]),
          pagination: pagination(page, result.total),
        };
      }

      if (section === "settings") {
        const [settingsResult, bays, products, applicationValues] = await Promise.all([
          supabaseSettingsPage(
            supabase,
            offset,
            filters,
          ),
          supabaseCount(supabase, "warehouse_bays"),
          supabaseCount(supabase, "products"),
          supabase
            .from("application_settings")
            .select("key,value")
            .in("key", ["variance_tolerance_kg", "timezone"]),
        ]);
        if (applicationValues.error) throw applicationValues.error;
        const values = applicationValues.data ?? [];
        return {
          ...base,
          metrics: metrics(base, [
            [bays, "Warehouse bays"],
            [products, "Product types"],
            [
              `${String(values.find((row) => row.key === "variance_tolerance_kg")?.value.value ?? 0.5)} kg`,
              "Default tolerance",
            ],
            [
              String(values.find((row) => row.key === "timezone")?.value.value ?? "Pacific/Auckland"),
              "Business timezone",
            ],
          ]),
          rows: settingsResult.rows.map((row) => [
            row.entity,
            row.name,
            row.record_id,
            row.configuration,
            row.active ? "Active" : "Inactive",
            dateLabel(row.updated_at),
          ]),
          pagination: pagination(page, settingsResult.total),
          query: normalizedFilters(filters),
        };
      }

      return base;
    }

    async function supabaseRows<T>(
      supabase: Supabase,
      table: string,
      select: string,
    ): Promise<T[]> {
      const { data, error } = await supabase
        .from(table)
        .select(select)
        .limit(500);
      if (error) throw error;
      return (data ?? []) as T[];
    }

    async function supabasePage<T>(
      supabase: Supabase,
      table: string,
      select: string,
      offset: number,
      orderBy: string,
      ascending = true,
    ): Promise<{ rows: T[]; total: number }> {
      const { data, error, count } = await supabase
        .from(table)
        .select(select, { count: "exact" })
        .order(orderBy, { ascending })
        .range(offset, offset + modulePageSize - 1);
      if (error) throw error;
      return { rows: (data ?? []) as T[], total: count ?? 0 };
    }

    async function supabaseSettingsPage(
      supabase: Supabase,
      offset: number,
      filters: ModuleDataFilters,
    ): Promise<{
      rows: Array<{
        entity: string;
        name: string;
        record_id: string;
        configuration: string;
        active: boolean;
        updated_at: string;
      }>;
      total: number;
    }> {
      let request = supabase
        .from("settings_module_records")
        .select("*", { count: "exact" })
        .order("entity")
        .order("name");
      const normalized = normalizedFilters(filters);
      if (normalized.search) {
        request = request.ilike(
          "search_text",
          `%${normalized.search.replaceAll("%", "\\%").replaceAll("_", "\\_")}%`,
        );
      }
      if (normalized.filter !== "all") {
        request = request.eq("entity", normalized.filter);
      }
      const { data, error, count } = await request.range(
        offset,
        offset + modulePageSize - 1,
      );
      if (error) throw error;
      return {
        rows: data ?? [],
        total: count ?? 0,
      };
    }

    async function supabaseCount(supabase: Supabase, table: string): Promise<number> {
      const { count, error } = await supabase
        .from(table)
        .select("*", { count: "exact", head: true });
      if (error) throw error;
      return count ?? 0;
    }

async function loadJobOrders(
  base: ModuleConfig,
  page: number,
  offset: number,
): Promise<ModuleConfig> {
  const [rows, summary] = await Promise.all([
    query<{
      job_number: string;
      product_name: string;
      qc_name: string | null;
      current_shift: string | null;
      required_weight_kg: string;
      progress: string;
      priority: string;
      status: string;
      total_count: number;
    }>(`
      select jo.order_number as job_number, p.name product_name,
        dashboard.qc_name, dashboard.current_shift,
        jo.required_kg as required_weight_kg,
        least(100, round(coalesce(sum(ps.packed_kg), 0) / jo.required_kg * 100, 1)) progress,
        jo.priority, initcap(replace(jo.status::text, '_', ' ')) status,
        count(*) over()::int total_count
      from job_orders jo
      join products p on p.id = jo.product_id
      left join job_order_dashboard dashboard on dashboard.id = jo.id
      left join production_sessions ps on ps.job_order_id = jo.id
      group by jo.id, p.name, dashboard.qc_name, dashboard.current_shift
      order by jo.created_at desc
      limit $1 offset $2
    `, [modulePageSize, offset]),
    query<Record<string, number | string>>(`
      select
        count(*) filter (        where status not in ('COMPLETED','CANCELLED')) active,
          count(*) filter (where status = 'READY_FOR_PRODUCTION') ready,
          count(*) filter (where status = 'QC_PENDING') qc_pending,
        count(*) filter (
          where (due_at at time zone 'Pacific/Auckland')::date
            = (now() at time zone 'Pacific/Auckland')::date
        ) due_today
      from job_orders
    `),
  ]);
  const counts = summary.rows[0];
  return {
    ...base,
    metrics: metrics(base, [
      [counts.active, "Open production work"],
      [counts.ready, "Stock release required"],
      [counts.qc_pending, "Final sign-off"],
      [counts.due_today, "Due in local business date"],
    ]),
    rows: rows.rows.map((row) => [
      row.job_number,
      row.product_name,
      `${row.qc_name ?? "Unassigned"}${row.current_shift ? ` · ${row.current_shift}` : ""}`,
      `${number(row.required_weight_kg)} kg`,
      `${number(row.progress)}%`,
      row.priority,
      row.status,
    ]),
    pagination: pagination(page, rows.rows[0]?.total_count ?? 0),
  };
}

async function loadProduction(
  base: ModuleConfig,
  page: number,
  offset: number,
): Promise<ModuleConfig> {
  const [rows, summary] = await Promise.all([
    query<{
      session_number: string;
      job_number: string;
      shift_name: string;
      qc_name: string;
      packed_kg: string;
      status: string;
      total_count: number;
    }>(`
      select ps.session_number, jo.order_number as job_number, s.name as shift_name,
        pr.full_name qc_name, ps.packed_kg,
        initcap(replace(ps.status, '_', ' ')) status,
        count(*) over()::int total_count
      from production_sessions ps
      join job_orders jo on jo.id = ps.job_order_id
      join shifts s on s.id = ps.shift_id
      left join profiles pr on pr.id = ps.qc_user_id
      order by ps.production_date desc, ps.started_at desc
      limit $1 offset $2
    `, [modulePageSize, offset]),
    query<Record<string, number | string>>(`
      select
        dm.packed_today_kg packed,
        dm.boxes_today boxes,
        dm.pallets_today pallets,
        (select count(*) from production_sessions where status = 'OPEN') active
      from dashboard_metrics dm
    `),
  ]);
  const counts = summary.rows[0];
  return {
    ...base,
    metrics: metrics(base, [
      [`${number(counts.packed)} kg`, "Packed in current business date"],
      [counts.boxes, "Completed today"],
      [counts.pallets, "Completed today"],
      [counts.active, "Open shift sessions"],
    ]),
    rows: rows.rows.map((row) => [
      row.session_number,
      row.job_number,
      row.shift_name,
      row.qc_name ?? "Unassigned",
      `${number(row.packed_kg)} kg`,
      row.status,
    ]),
    pagination: pagination(page, rows.rows[0]?.total_count ?? 0),
  };
}

async function loadWarehouse(
  base: ModuleConfig,
  page: number,
  offset: number,
): Promise<ModuleConfig> {
  const [rows, summary] = await Promise.all([
    query<{
      container_id: string;
      product_name: string;
      batch_number: string;
      bay_name: string | null;
      container_type: string;
      current_weight_kg: string;
      status: string;
      total_count: number;
    }>(`
      select ic.container_id, p.name product_name, pb.batch_number,
        wb.name bay_name, ct.name container_type, ic.current_weight_kg,
        initcap(replace(ic.status::text, '_', ' ')) status,
        count(*) over()::int total_count
      from inventory_containers ic
      join products p on p.id = ic.product_id
      join processing_batches pb on pb.id = ic.batch_id
      left join warehouse_bays wb on wb.id = ic.bay_id
      join container_types ct on ct.id = ic.container_type_id
      order by wb.bay_number nulls last, ic.container_id
      limit $1 offset $2
    `, [modulePageSize, offset]),
    query<Record<string, number | string>>(`
      select
        available_weight_kg available,
        active_containers active,
        quarantined_containers awaiting,
        empty_containers empty
      from operations_inventory_snapshot
    `),
  ]);
  const counts = summary.rows[0];
  return {
    ...base,
    metrics: metrics(base, [
      [`${number(counts.available)} kg`, "Across active bays"],
      [counts.active, "Active physical containers"],
      [counts.awaiting, "Quarantine or relocation"],
      [counts.empty, "Retained for traceability"],
    ]),
    rows: rows.rows.map((row) => [
      row.container_id,
      row.product_name,
      row.batch_number,
      row.bay_name ?? "Unassigned",
      row.container_type,
      `${number(row.current_weight_kg)} kg`,
      row.status,
    ]),
    pagination: pagination(page, rows.rows[0]?.total_count ?? 0),
  };
}

async function loadInventory(
  base: ModuleConfig,
  page: number,
  offset: number,
): Promise<ModuleConfig> {
  const [rows, summary] = await Promise.all([
    query<{
      container_id: string;
      product_name: string;
      batch_number: string;
      bay_name: string | null;
      container_type: string;
      current_weight_kg: string;
      status: string;
      total_count: number;
    }>(`
      select ic.container_id, p.name product_name, pb.batch_number,
        wb.name bay_name, ct.name container_type, ic.current_weight_kg,
        initcap(replace(ic.status::text, '_', ' ')) status,
        count(*) over()::int total_count
      from inventory_containers ic
      join products p on p.id = ic.product_id
      join processing_batches pb on pb.id = ic.batch_id
      left join warehouse_bays wb on wb.id = ic.bay_id
      join container_types ct on ct.id = ic.container_type_id
      order by ic.created_at desc
      limit $1 offset $2
    `, [modulePageSize, offset]),
    query<Record<string, number | string>>(`
      select
        (select available_weight_kg from operations_inventory_snapshot) available,
        coalesce((select sum(quantity_kg - consumed_kg) from inventory_reservations where released_at is null and consumed_at is null), 0) reserved,
        count(*) filter (where status = 'PARTIALLY_USED') partial,
        count(*) filter (where status = 'QUARANTINED') discrepancies
      from inventory_containers
    `),
  ]);
  const counts = summary.rows[0];
  return {
    ...base,
    metrics: metrics(base, [
      [`${number(counts.available)} kg`, "Available, excluding quarantined"],
      [`${number(counts.reserved)} kg`, "Reserved for orders"],
      [counts.partial, "Partially used containers"],
      [counts.discrepancies, "Quarantined discrepancies"],
    ]),
    rows: rows.rows.map((row) => [
      row.container_id,
      row.product_name,
      row.batch_number,
      row.bay_name ?? "Unassigned",
      row.container_type,
      `${number(row.current_weight_kg)} kg`,
      row.status,
    ]),
    pagination: pagination(page, rows.rows[0]?.total_count ?? 0),
  };
}

async function loadPackaging(
  base: ModuleConfig,
  page: number,
  offset: number,
): Promise<ModuleConfig> {
  const result = await query<{
    sku: string;
    name: string;
    available_quantity: string;
    minimum_stock: string;
    reserved: string;
    total_count: number;
  }>(`
    select pm.sku, pm.name, coalesce(pi.quantity, 0) available_quantity, pm.minimum_stock,
    coalesce(sum(jop.required_quantity) filter (
      where jo.status not in ('COMPLETED', 'CANCELLED')
    ), 0) reserved,
    count(*) over()::int total_count
    from packaging_materials pm
    left join packaging_inventory pi on pi.material_id = pm.id
    left join job_order_packaging jop on jop.material_id = pm.id
    left join job_orders jo on jo.id = jop.job_order_id
    group by pm.id, pi.quantity
    order by pm.name
    limit $1 offset $2
  `, [modulePageSize, offset]);
  const lowStock = result.rows.filter(
    (row) => Number(row.available_quantity) < Number(row.minimum_stock),
  ).length;
  return {
    ...base,
    metrics: metrics(base, [
      [result.rows.length, "Configured materials"],
      [lowStock, "Below minimum"],
      [
        number(
          result.rows.reduce((total, row) => total + Number(row.reserved), 0),
        ),
        "Units required by orders",
      ],
      [result.rows.filter((row) => Number(row.available_quantity) === 0).length, "Out of stock"],
    ]),
    rows: result.rows.map((row) => {
      const low = Number(row.available_quantity) < Number(row.minimum_stock);
      return [
        row.sku,
        row.name,
        number(row.available_quantity),
        number(row.minimum_stock),
        number(row.reserved),
        low ? "Low Stock" : "Healthy",
      ];
    }),
    pagination: pagination(page, result.rows[0]?.total_count ?? 0),
  };
}

async function loadQualityControl(
  base: ModuleConfig,
  page: number,
  offset: number,
  filters: ModuleDataFilters,
): Promise<ModuleConfig> {
  const normalized = normalizedFilters(filters);
  const [rows, summary] = await Promise.all([
    query<{
      session_number: string;
      job_number: string;
      shift_name: string;
      variance_kg: string;
      qc_name: string;
      status: string;
      packed_kg: string;
      correction_count: number;
      total_count: number;
    }>(`
      select ps.session_number, jo.order_number as job_number, s.name as shift_name,
        ps.packed_kg, ps.unexplained_variance_kg as variance_kg, pr.full_name qc_name,
        (select count(*)::int from qc_record_corrections c where c.production_session_id = ps.id) correction_count,
        case when qs.id is null then 'Review' else 'Signed' end status,
        count(*) over()::int total_count
      from production_sessions ps
      join job_orders jo on jo.id = ps.job_order_id
      join shifts s on s.id = ps.shift_id
      left join profiles pr on pr.id = ps.qc_user_id
      left join qc_shift_signoffs qs on qs.production_session_id = ps.id
      where $3 = 'all'
        or ($3 = 'attention' and qs.id is null)
        or ($3 = 'Review' and qs.id is null)
        or ($3 = 'Signed' and qs.id is not null)
      order by
        case when qs.id is null then 0 else 1 end,
        ps.production_date desc
      limit $1 offset $2
    `, [modulePageSize, offset, normalized.filter]),
    query<Record<string, number | string>>(`
      select
        (select count(*) from job_orders where status = 'QC_PENDING') qc_pending,
        (select count(*) from production_sessions where status = 'OPEN') open_handovers,
        (select count(*) from production_variances where approval_status = 'PENDING') variance_reviews,
        (select count(*) from qc_shift_signoffs
         where (signed_at at time zone 'Pacific/Auckland')::date
           = (now() at time zone 'Pacific/Auckland')::date) approved_today
    `),
  ]);
  const counts = summary.rows[0];
  return {
    ...base,
    metrics: metrics(base, [
      [counts.qc_pending, "Final inspections"],
      [counts.open_handovers, "Open shift records"],
      [counts.variance_reviews, "Variance reviews"],
      [counts.approved_today, "Signed today"],
    ]),
    rows: rows.rows.map((row) => [
      row.session_number,
      row.job_number,
      row.shift_name,
      `${number(row.packed_kg)} kg`,
      `${number(row.variance_kg)} kg`,
      row.qc_name ?? "Unassigned",
      row.status,
      String(row.correction_count),
    ]),
    pagination: pagination(page, rows.rows[0]?.total_count ?? 0),
    query: normalized,
  };
}

async function loadReports(
  base: ModuleConfig,
  page: number,
  filters: ModuleDataFilters,
): Promise<ModuleConfig> {
  const [counts, rows] = await Promise.all([
    query<{
    movements: number;
    sessions: number;
    variances: number;
    packaging: number;
    }>(`
    select
      (select count(*) from inventory_movements)::int movements,
      (select count(*) from production_sessions)::int sessions,
      (select count(*) from production_variances)::int variances,
      (select count(*) from packaging_movements)::int packaging
    `),
    query<{
      report: string;
      category: string;
      period: string;
      records: number;
      last_recorded: Date | null;
    }>(`
      select 'Inventory ledger' report, 'Inventory' category, 'All time' period,
        count(*)::int records, max(created_at) last_recorded
      from inventory_movements
      union all
      select 'Production sessions', 'Production', 'All time',
        count(*)::int, max(created_at)
      from production_sessions
      union all
      select 'Weight variances', 'Quality control', 'All time',
        count(*)::int, max(created_at)
      from production_variances
      union all
      select 'Packaging ledger', 'Packaging', 'All time',
        count(*)::int, max(created_at)
      from packaging_movements
    `),
  ]);
  const count = counts.rows[0];
  const reportRows = rows.rows.map((row) => [
    row.report,
    row.category,
    row.period,
    String(row.records),
    row.last_recorded
      ? new Intl.DateTimeFormat("en-NZ", {
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        }).format(row.last_recorded)
      : "No records",
    "Operations team",
  ]);
  const filteredRows = serverFilterRows(reportRows, filters, 1);
  return {
    ...base,
    metrics: metrics(base, [
      [count.movements, "Inventory ledger rows"],
      [count.sessions, "Production sessions"],
      [count.variances, "Variance records"],
      [count.packaging, "Packaging movements"],
    ]),
    rows: filteredRows.slice(
      (page - 1) * modulePageSize,
      page * modulePageSize,
    ),
    pagination: pagination(page, filteredRows.length),
    query: normalizedFilters(filters),
  };
}

async function loadUsers(
  base: ModuleConfig,
  page: number,
  offset: number,
): Promise<ModuleConfig> {
  const rows = await query<{
    id: string;
    full_name: string;
    email: string;
    role: string;
    active: boolean;
    total_count: number;
  }>(`
    select p.id, p.full_name, p.email,
      string_agg(r.code, ', ') role,
      p.active,
      count(*) over()::int total_count
    from profiles p
    left join user_roles ur on ur.user_id = p.id
    left join roles r on r.id = ur.role_id
    group by p.id
    order by p.created_at
    limit $1 offset $2
  `, [modulePageSize, offset]);
  return {
    ...base,
    metrics: metrics(base, [
      [rows.rows.filter((row) => row.active).length, "Active users"],
      [rows.rows.filter((row) => row.role?.includes("ADMIN")).length, "Administrators"],
      [rows.rows.filter((row) => row.role?.includes("QC")).length, "QC personnel"],
      [rows.rows.filter((row) => !row.active).length, "Inactive accounts"],
    ]),
    rows: rows.rows.map((row) => [
      row.id,
      row.full_name,
      row.role?.toUpperCase() ?? "UNASSIGNED",
      "All",
      row.active ? "Active" : "Inactive",
      "Database-backed",
      row.email,
    ]),
    pagination: pagination(page, rows.rows[0]?.total_count ?? 0),
  };
}

async function loadSettings(
  base: ModuleConfig,
  page: number,
  offset: number,
  filters: ModuleDataFilters,
): Promise<ModuleConfig> {
  const normalized = normalizedFilters(filters);
  const [rows, summary] = await Promise.all([
    query<{
      entity: string;
      name: string;
      record_id: string;
      configuration: string;
      active: boolean;
      updated_at: Date;
      total_count: number;
    }>(`
      select *, count(*) over()::int total_count
      from settings_module_records
      where ($3 = '' or search_text ilike '%' || $3 || '%')
        and ($4 = 'all' or entity = $4)
      order by entity, name
      limit $1 offset $2
    `, [
      modulePageSize,
      offset,
      normalized.search,
      normalized.filter,
    ]),
    query<{
      bays: number;
      products: number;
      tolerance: string;
      timezone: string;
    }>(`
      select
        (select count(*) from warehouse_bays where active)::int bays,
        (select count(*) from products where active)::int products,
        coalesce((select value ->> 'value' from application_settings
          where key = 'variance_tolerance_kg'), '0.5') tolerance,
        coalesce((select value ->> 'value' from application_settings
          where key = 'timezone'), 'Pacific/Auckland') timezone
    `),
  ]);
  const current = summary.rows[0];
  return {
    ...base,
    metrics: metrics(base, [
      [current.bays, "Active warehouse bays"],
      [rows.rows[0]?.total_count ?? 0, "Matching records"],
      [`${number(current.tolerance)} kg`, "Default tolerance"],
      [current.timezone, "Business timezone"],
    ]),
    rows: rows.rows.map((row) => [
      row.entity,
      row.name,
      row.record_id,
      row.configuration,
      row.active ? "Active" : "Inactive",
      dateLabel(row.updated_at),
    ]),
    pagination: pagination(page, rows.rows[0]?.total_count ?? 0),
    query: normalized,
  };
}

function normalizedFilters(filters: ModuleDataFilters): {
  search: string;
  filter: string;
} {
  return {
    search: filters.search?.trim() ?? "",
    filter: filters.filter?.trim() || "all",
  };
}

function normalizeModuleFilters(
  section: string,
  filters: ModuleDataFilters,
): ModuleDataFilters {
  if (
    section === "quality-control" &&
    (!filters.filter || filters.filter === "all")
  ) {
    return { ...filters, filter: "attention" };
  }
  return filters;
}

function serverFilterRows(
  rows: string[][],
  filters: ModuleDataFilters,
  categoryIndex: number,
): string[][] {
  const normalized = normalizedFilters(filters);
  const needle = normalized.search.toLowerCase();
  return rows.filter(
    (row) =>
      (!needle || row.some((cell) => cell.toLowerCase().includes(needle))) &&
      (normalized.filter === "all" ||
        row[categoryIndex].toLowerCase() === normalized.filter.toLowerCase()),
  );
}

function metrics(
  base: ModuleConfig,
  entries: Array<[string | number | undefined, string]>,
) {
  return entries.map(([value, note], index) => ({
    label: base.metrics[index]?.label ?? "Metric",
    value: String(value ?? 0),
    note,
  }));
}

function pagination(
  page: number,
  total: number,
): NonNullable<ModuleConfig["pagination"]> {
  return {
    page,
    pageSize: modulePageSize,
    total,
  };
}

function number(value: string | number): string {
  return new Intl.NumberFormat("en-NZ", { maximumFractionDigits: 1 }).format(
    Number(value),
  );
}

function sum<T>(rows: T[], value: (row: T) => string | number): number {
  return rows.reduce((total, row) => total + Number(value(row)), 0);
}

function dateLabel(value: string | Date): string {
  return new Intl.DateTimeFormat("en-NZ", {
    day: "numeric",
    month: "short",
  }).format(new Date(value));
}

function titleCase(value: string): string {
  return value
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/\b\w/g, (character) => character.toUpperCase());
}
