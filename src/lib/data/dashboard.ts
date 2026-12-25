import { demoDashboardData } from "@/lib/demo-data";
import { isLocalDatabaseConfigured, query } from "@/lib/db";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { DashboardData, JobOrder } from "@/lib/types";
import { redirect } from "next/navigation";

export async function getDashboardData(
  includeClosed = false,
): Promise<DashboardData> {
  if (isLocalDatabaseConfigured()) {
    return getLocalDashboardData(includeClosed);
  }

  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    return demoDashboardData;
  }

  async function getLocalDashboardData(
    includeClosedOrders: boolean,
  ): Promise<DashboardData> {
    const [ordersResult, baysResult, metricsResult, trendResult, varianceResult, activityResult] = await Promise.all([
      query<{
        id: string;
        order_number: string;
        customer: string;
        product_name: string;
        priority: string;
        required_kg: string;
        planned_start_at: string | null;
        weight_per_box_kg: string;
        boxes_per_pallet: number;
        instructions: string | null;
        notes: string | null;
        current_session_number: string | null;
        current_session_open: boolean;
        packed_kg: string;
        remaining_kg: string;
        progress: string;
        boxes_completed: number;
        pallets_completed: number;
        due_date: string;
        current_shift: string | null;
        qc_name: string | null;
        status: string;
        last_handover: string | null;
        product_on_hand_kg: string;
        product_reserved_kg: string;
        product_reserved_other_kg: string;
        product_surplus_kg: string;
        product_ready: boolean;
        packaging_status: string;
        packaging_requirements: DashboardData["orders"][number]["packagingRequirements"];
        shift_summary: DashboardData["orders"][number]["shiftSummary"];
      }>(`
        select *
        from job_order_dashboard
        ${includeClosedOrders ? "" : "where status not in ('Completed', 'Cancelled')"}
        order by priority_rank, due_date
        limit 50
      `),
      query<{
        bay_number: string;
        name: string;
        available_kg: string;
        container_count: number;
        utilization: string;
        products: string[] | null;
      }>(`
        select *
        from warehouse_bay_dashboard
        order by bay_number
      `),
      query<{
        packed_today_kg: string;
        boxes_today: number;
        pallets_today: number;
        waste_today_kg: string;
        variance_today_kg: string;
        active_orders: number;
        completed_today: number;
        qc_pending: number;
      }>(`
        select * from dashboard_metrics
      `),
      query<{
        production_date: Date;
        shift_id: string;
        shift_name: string;
        packed_kg: string;
        boxes_completed: number;
        pallets_completed: number;
        waste_kg: string;
        session_count: number;
      }>(`
        select *
        from production_shift_trend
        where production_date >= current_date - 6
        order by production_date, shift_name
      `),
      query<{
        order_number: string;
        unexplained_variance_kg: string;
        explanation: string | null;
      }>(`
        select jo.order_number, pv.unexplained_variance_kg, pv.explanation
        from production_variances pv
        join production_sessions ps on ps.id = pv.production_session_id
        join job_orders jo on jo.id = ps.job_order_id
        where abs(pv.unexplained_variance_kg) > pv.tolerance_kg
          and pv.approval_status = 'PENDING'
        order by abs(pv.unexplained_variance_kg) desc, pv.created_at desc
        limit 1
      `),
      query<{
        movement_type: string;
        container_id: string;
        quantity_kg: string;
        created_at: Date;
      }>(`
        select im.movement_type, ic.container_id, im.quantity_kg, im.created_at
        from inventory_movements im
        join inventory_containers ic on ic.id = im.container_id
        order by im.created_at desc
        limit 5
      `),
    ]);

    const metric = metricsResult.rows[0];

    return {
      source: "postgres",
      metrics: {
        packedTodayKg: Number(metric.packed_today_kg),
        boxesToday: Number(metric.boxes_today),
        palletsToday: Number(metric.pallets_today),
        activeOrders: Number(metric.active_orders),
        completedToday: Number(metric.completed_today),
        qcPending: Number(metric.qc_pending),
        wasteTodayKg: Number(metric.waste_today_kg),
        varianceTodayKg: Number(metric.variance_today_kg),
      },
      orders: ordersResult.rows.map((row) => ({
        id: row.id,
        number: row.order_number,
        customer: row.customer,
        product: row.product_name,
        priority: titleCase(row.priority) as JobOrder["priority"],
        requiredKg: Number(row.required_kg),
        plannedStartAt: row.planned_start_at,
        weightPerBoxKg: Number(row.weight_per_box_kg),
        boxesPerPallet: Number(row.boxes_per_pallet),
        instructions: row.instructions,
        notes: row.notes,
        currentSessionNumber: row.current_session_number,
        currentSessionOpen: Boolean(row.current_session_open),
        packedKg: Number(row.packed_kg),
        remainingKg: Number(row.remaining_kg),
        progress: Number(row.progress),
        boxes: Number(row.boxes_completed),
        pallets: Number(row.pallets_completed),
        due: row.due_date,
        shift: row.current_shift ?? "Not started",
        qc: row.qc_name ?? "Awaiting assignment",
        status: normalizeStatus(row.status) as JobOrder["status"],
        lastHandover: row.last_handover ?? "No handover yet",
        productOnHandKg: Number(row.product_on_hand_kg),
        productReservedKg: Number(row.product_reserved_kg),
        productReservedOtherKg: Number(row.product_reserved_other_kg),
        productSurplusKg: Number(row.product_surplus_kg),
        productReady: row.product_ready,
        packagingStatus: normalizePackagingStatus(row.packaging_status),
        packagingRequirements: normalizePackagingRequirements(row.packaging_requirements),
        shiftSummary: normalizeShiftSummary(row.shift_summary),
      })),
      bays: baysResult.rows.map((row) => {
        const utilization = Number(row.utilization ?? 0);
        return {
          number: row.bay_number,
          name: row.name,
          weightKg: Number(row.available_kg),
          containers: Number(row.container_count),
          utilization,
          products: row.products ?? [],
          status:
            utilization >= 80
              ? ("Near capacity" as const)
              : Number(row.available_kg) === 0
                ? ("Low stock" as const)
                : ("Operational" as const),
        };
      }),
      productionTrend: buildProductionTrend(
        trendResult.rows.map((row) => ({
          productionDate: row.production_date,
          shiftId: row.shift_id,
          shiftName: row.shift_name,
          packedKg: Number(row.packed_kg),
          boxes: Number(row.boxes_completed),
          pallets: Number(row.pallets_completed),
          wasteKg: Number(row.waste_kg),
          sessionCount: Number(row.session_count),
        })),
      ),
      qcAttention: varianceResult.rows[0]
        ? {
            jobNumber: varianceResult.rows[0].order_number,
            varianceKg: Number(varianceResult.rows[0].unexplained_variance_kg),
            explanation:
              varianceResult.rows[0].explanation ??
              "Variance explanation and Team Leader review are required before final sign-off.",
          }
        : null,
      recentActivity: activityResult.rows.map((row) => ({
        title: titleCase(row.movement_type),
        detail: `${row.container_id} · ${number(row.quantity_kg)} kg`,
        time: relativeTime(row.created_at),
      })),
    };
  }

  function titleCase(value: string): string {
    return value
      .replaceAll("_", " ")
      .replace(/\b\w/g, (character) => character.toUpperCase());
  }

  function number(value: string): string {
    return new Intl.NumberFormat("en-NZ", { maximumFractionDigits: 1 }).format(
      Number(value),
    );
  }

  function relativeTime(date: Date): string {
    const minutes = Math.max(0, Math.round((Date.now() - date.getTime()) / 60000));
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.round(hours / 24)}d ago`;
  }

  function normalizeStatus(value: string): string {
    return value.replace(/\bQc\b/, "QC");
  }

  function normalizePackagingStatus(
    value: string,
  ): JobOrder["packagingStatus"] {
    if (value === "READY") return "Ready";
    if (value === "SHORTAGE") return "Shortage";
    return "Not configured";
  }

  function normalizePackagingRequirements(
    value: unknown,
  ): JobOrder["packagingRequirements"] {
    if (!Array.isArray(value)) return [];
    return value.map((item) => ({
      materialId: String(item.materialId ?? ""),
      name: String(item.name ?? "Unknown material"),
      sku: String(item.sku ?? ""),
      required: Number(item.required ?? 0),
      available: Number(item.available ?? 0),
      reserved: Number(item.reserved ?? 0),
      shortage: Number(item.shortage ?? 0),
    }));
  }

  function normalizeShiftSummary(value: unknown): JobOrder["shiftSummary"] {
    if (!Array.isArray(value)) return [];
    return value.map((item) => ({
      name: String(item.name ?? "Unknown shift"),
      packedKg: Number(item.packedKg ?? 0),
      boxes: Number(item.boxes ?? 0),
      pallets: Number(item.pallets ?? 0),
      wasteKg: Number(item.wasteKg ?? 0),
      sessionCount: Number(item.sessionCount ?? 0),
      qcOperators: Array.isArray(item.qcOperators)
        ? item.qcOperators.map(String)
        : [],
    }));
  }

  function buildProductionTrend(
    rows: Array<{
      productionDate: Date | string;
      shiftId: string;
      shiftName: string;
      packedKg: number;
      boxes: number;
      pallets: number;
      wasteKg: number;
      sessionCount: number;
    }>,
  ): DashboardData["productionTrend"] {
    const dates = new Map<string, DashboardData["productionTrend"][number]>();
    for (const row of rows) {
      const key =
        row.productionDate instanceof Date
          ? row.productionDate.toISOString().slice(0, 10)
          : String(row.productionDate).slice(0, 10);
      const day = dates.get(key) ?? {
        label: key,
        packedKg: 0,
        boxes: 0,
        pallets: 0,
        wasteKg: 0,
        shifts: [],
      };
      day.packedKg += row.packedKg;
      day.boxes += row.boxes;
      day.pallets += row.pallets;
      day.wasteKg += row.wasteKg;
      day.shifts.push({
        id: row.shiftId,
        name: row.shiftName,
        packedKg: row.packedKg,
        boxes: row.boxes,
        pallets: row.pallets,
        wasteKg: row.wasteKg,
        sessionCount: row.sessionCount,
      });
      dates.set(key, day);
    }
    const sorted = [...dates.entries()].sort(([left], [right]) =>
      left.localeCompare(right),
    );
    return sorted.map(([key, day], index) => ({
      ...day,
      label:
        index === sorted.length - 1
          ? "Today"
          : new Intl.DateTimeFormat("en-NZ", {
              day: "numeric",
              month: "short",
              timeZone: "UTC",
            }).format(new Date(`${key}T00:00:00Z`)),
    }));
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const ordersQuery = supabase
    .from("job_order_dashboard")
    .select("*")
    .not("id", "eq", "00000000-0000-0000-0000-000000000000")
    .order("priority_rank")
    .limit(50);
  if (!includeClosed) {
    ordersQuery.neq("status", "Completed").neq("status", "Cancelled");
  }
  const [ordersResult, baysResult, metricsResult] = await Promise.all([
    ordersQuery,
    supabase
      .from("warehouse_bay_dashboard")
      .select("*")
      .order("bay_number"),
    supabase.from("dashboard_metrics").select("*").single(),
  ]);
  const { data: orderRows, error: orderError } = ordersResult;

  if (orderError) {
    console.error("Unable to load dashboard orders:", orderError.message);
    return { ...demoDashboardData, source: "demo" };
  }

  const orders: JobOrder[] = (orderRows ?? []).map((row) => ({
    id: row.id,
    number: row.order_number,
    customer: row.customer,
    product: row.product_name,
    priority: row.priority,
    requiredKg: Number(row.required_kg),
    plannedStartAt: row.planned_start_at,
    weightPerBoxKg: Number(row.weight_per_box_kg),
    boxesPerPallet: Number(row.boxes_per_pallet),
    instructions: row.instructions,
    notes: row.notes,
    currentSessionNumber: row.current_session_number,
    currentSessionOpen: Boolean(row.current_session_open),
    packedKg: Number(row.packed_kg),
    remainingKg: Number(row.remaining_kg),
    progress: Number(row.progress),
    boxes: Number(row.boxes_completed),
    pallets: Number(row.pallets_completed),
    due: row.due_date,
    shift: row.current_shift ?? "Not started",
    qc: row.qc_name ?? "Awaiting assignment",
    status: row.status,
    lastHandover: row.last_handover ?? "No handover yet",
    productOnHandKg: Number(row.product_on_hand_kg),
    productReservedKg: Number(row.product_reserved_kg),
    productReservedOtherKg: Number(row.product_reserved_other_kg),
    productSurplusKg: Number(row.product_surplus_kg),
    productReady: Boolean(row.product_ready),
    packagingStatus: normalizePackagingStatus(row.packaging_status),
    packagingRequirements: normalizePackagingRequirements(row.packaging_requirements),
    shiftSummary: normalizeShiftSummary(row.shift_summary),
  }));

  const { data: bayRows, error: bayError } = baysResult;

  if (bayError) {
    console.error("Unable to load warehouse bays:", bayError.message);
  }

  const { data: metricRows, error: metricError } = metricsResult;

  if (metricError) {
    console.error("Unable to load dashboard metrics:", metricError.message);
  }

  const metrics = metricRows ?? {
    packed_today_kg: 0,
    boxes_today: 0,
    pallets_today: 0,
    active_orders: 0,
    completed_today: 0,
    qc_pending: 0,
    waste_today_kg: 0,
    variance_today_kg: 0,
  };

  const startDate = new Date();
  startDate.setDate(startDate.getDate() - 6);
  const [trendResult, varianceResult, activityResult] = await Promise.all([
    supabase
      .from("production_shift_trend")
      .select(
        "production_date,shift_id,shift_name,packed_kg,boxes_completed,pallets_completed,waste_kg,session_count",
      )
      .gte("production_date", startDate.toISOString().slice(0, 10))
      .order("production_date"),
    supabase
      .from("production_variances")
      .select(
        "unexplained_variance_kg,tolerance_kg,explanation,production_sessions(job_orders(order_number))",
      )
      .eq("approval_status", "PENDING")
      .order("created_at", { ascending: false })
      .limit(25),
    supabase
      .from("inventory_movements")
      .select(
        "movement_type,quantity_kg,created_at,inventory_containers(container_id)",
      )
      .order("created_at", { ascending: false })
      .limit(5),
  ]);

  if (trendResult.error) {
    console.error("Unable to load production trend:", trendResult.error.message);
  }
  if (varianceResult.error) {
    console.error("Unable to load production variance:", varianceResult.error.message);
  }
  if (activityResult.error) {
    console.error("Unable to load recent activity:", activityResult.error.message);
  }

  const productionTrend = buildProductionTrend(
    (trendResult.data ?? []).map((row) => ({
      productionDate: row.production_date,
      shiftId: row.shift_id,
      shiftName: row.shift_name,
      packedKg: Number(row.packed_kg),
      boxes: Number(row.boxes_completed),
      pallets: Number(row.pallets_completed),
      wasteKg: Number(row.waste_kg),
      sessionCount: Number(row.session_count),
    })),
  );
  const varianceRows = varianceResult.data as Array<{
    unexplained_variance_kg: string;
    tolerance_kg: string;
    explanation: string | null;
    production_sessions: {
      job_orders: { order_number: string } | null;
    } | null;
  }> | null;
  const variance = varianceRows?.find(
    (row) =>
      Math.abs(Number(row.unexplained_variance_kg)) >
      Number(row.tolerance_kg),
  );
  const activities = activityResult.data as Array<{
    movement_type: string;
    quantity_kg: string;
    created_at: string;
    inventory_containers: { container_id: string } | null;
  }> | null;

  return {
    source: "supabase",
    metrics: {
      packedTodayKg: Number(metrics.packed_today_kg),
      boxesToday: Number(metrics.boxes_today),
      palletsToday: Number(metrics.pallets_today),
      activeOrders: Number(metrics.active_orders),
      completedToday: Number(metrics.completed_today),
      qcPending: Number(metrics.qc_pending),
      wasteTodayKg: Number(metrics.waste_today_kg),
      varianceTodayKg: Number(metrics.variance_today_kg),
    },
    orders,
    bays: (bayRows ?? []).map((row) => ({
      number: row.bay_number,
      name: row.name,
      weightKg: Number(row.available_kg),
      containers: Number(row.container_count),
      utilization: Number(row.utilization),
      products: row.products ?? [],
      status: row.status,
    })),
    productionTrend,
    qcAttention: variance
      ? {
          jobNumber:
            variance.production_sessions?.job_orders?.order_number ??
            "Unassigned order",
          varianceKg: Number(variance.unexplained_variance_kg),
          explanation:
            variance.explanation ??
            "Variance explanation and Team Leader review are required before final sign-off.",
        }
      : null,
    recentActivity: (activities ?? []).map((row) => ({
      title: titleCase(row.movement_type),
      detail: `${row.inventory_containers?.container_id ?? "Unknown container"} · ${number(row.quantity_kg)} kg`,
      time: relativeTime(new Date(row.created_at)),
    })),
  };
}
