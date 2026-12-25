import { isLocalDatabaseConfigured, query } from "@/lib/db";
import {
  createSupabaseServerClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";

export interface InventoryActionOptions {
  products: Array<{ value: string; label: string }>;
  bays: Array<{ value: string; label: string }>;
  containerTypes: Array<{ value: string; label: string }>;
  containers: Array<{ value: string; label: string }>;
  sessionContainers: Record<string, Array<{ value: string; label: string }>>;
  openOrders: Array<{ value: string; label: string }>;
  productionOrders: Array<{ value: string; label: string }>;
  openSessions: Array<{ value: string; label: string }>;
  shifts: Array<{ value: string; label: string }>;
  qcPendingOrders: Array<{ value: string; label: string }>;
  pendingVariances: Array<{ value: string; label: string }>;
  signedHandovers: Array<{ value: string; label: string }>;
  signedFinalOrders: Array<{ value: string; label: string }>;
  varianceRecords: Array<{ value: string; label: string }>;
}

export async function getInventoryActionOptions(): Promise<InventoryActionOptions> {
  if (isLocalDatabaseConfigured()) {
    const [products, bays, containerTypes, containers, orders, sessions, shifts, qcPending, variances, signedHandovers, signedFinalOrders, varianceRecords] = await Promise.all([
      query<{ name: string }>("select name from products where active order by name"),
      query<{ bay_number: string; name: string }>(
        "select bay_number, name from warehouse_bays where active order by bay_number",
      ),
      query<{ code: string; name: string }>(
        "select code, name from container_types where active order by name",
      ),
      query<{ container_id: string; product_name: string; current_weight_kg: string; status: string }>(
        `select ic.container_id, p.name product_name,
          ic.current_weight_kg, ic.status
         from inventory_containers ic
         join products p on p.id = ic.product_id
         where ic.status <> 'QUARANTINED'
         order by ic.container_id`,
      ),
      query<{ order_number: string; product_name: string; status: string }>(
        `select jo.order_number, p.name product_name, jo.status
         from job_orders jo
         join products p on p.id = jo.product_id
         where jo.status not in ('COMPLETED', 'CANCELLED')
         order by jo.due_at`,
      ),
      query<{ session_number: string; order_number: string; product_name: string; shift_name: string; qc_name: string }>(
         `select ps.session_number, jo.order_number, product.name product_name,
          s.name shift_name, p.full_name qc_name
          from production_sessions ps
          join job_orders jo on jo.id = ps.job_order_id
          join products product on product.id = jo.product_id
          join shifts s on s.id = ps.shift_id
          join profiles p on p.id = ps.qc_user_id
          where ps.status = 'OPEN'
          order by ps.started_at`,
      ),
      query<{ name: string }>(
         "select name from shifts where active order by start_time",
      ),
      query<{ order_number: string; product_name: string }>(
         `select e.order_number, e.product_name
          from final_qc_eligibility e
          where e.eligible
          order by e.order_number`,
      ),
      query<{ id: string; order_number: string; variance: string }>(
         `select pv.id::text, jo.order_number, pv.unexplained_variance_kg::text variance
          from production_variances pv
          join production_sessions ps on ps.id = pv.production_session_id
          join job_orders jo on jo.id = ps.job_order_id
          where pv.approval_status = 'PENDING'
            and abs(pv.unexplained_variance_kg) > pv.tolerance_kg
          order by pv.created_at desc`,
      ),
      query<{ reference: string; order_number: string }>(
        `select ps.session_number reference, jo.order_number
         from qc_shift_signoffs q
         join production_sessions ps on ps.id = q.production_session_id
         join job_orders jo on jo.id = ps.job_order_id
         order by q.signed_at desc
         limit 100`,
      ),
      query<{ reference: string; signed_at: Date }>(
        `select jo.order_number reference, q.signed_at
         from qc_final_signoffs q
         join job_orders jo on jo.id = q.job_order_id
         order by q.signed_at desc
         limit 100`,
      ),
      query<{ id: string; order_number: string; variance: string }>(
        `select pv.id::text, jo.order_number, pv.unexplained_variance_kg::text variance
         from production_variances pv
         join production_sessions ps on ps.id = pv.production_session_id
         join job_orders jo on jo.id = ps.job_order_id
         order by pv.created_at desc
         limit 100`,
      ),
    ]);
    return {
      products: products.rows.map((row) => ({ value: row.name, label: row.name })),
      bays: bays.rows.map((row) => ({
        value: row.bay_number,
        label: `Bay ${row.bay_number} · ${row.name}`,
      })),
      containerTypes: containerTypes.rows.map((row) => ({
        value: row.code,
        label: row.name,
      })),
      containers: containers.rows.map((row) => ({
        value: row.container_id,
        label: `${row.container_id} · ${row.product_name} · ${row.current_weight_kg} kg (${row.status})`,
      })),
      sessionContainers: containersBySession(
        sessions.rows.map((session) => ({
          session: session.session_number,
          product: session.product_name,
        })),
        containers.rows,
      ),
      openOrders: orders.rows.map((row) => ({
        value: row.order_number,
        label: `${row.order_number} · ${row.product_name}`,
      })),
      productionOrders: orders.rows
        .filter(
          (row) =>
            ["READY_FOR_PRODUCTION", "IN_PROGRESS"].includes(row.status) &&
            !sessions.rows.some(
              (session) => session.order_number === row.order_number,
            ),
        )
        .map((row) => ({
        value: row.order_number,
        label: `${row.order_number} · ${row.product_name}`,
        })),
      openSessions: sessions.rows.map((row) => ({
        value: row.session_number,
        label: `${row.session_number} · ${row.order_number} · ${row.shift_name} · ${row.qc_name}`,
      })),
      shifts: shifts.rows.map((row) => ({ value: row.name, label: row.name })),
      qcPendingOrders: qcPending.rows.map((row) => ({
        value: row.order_number,
        label: `${row.order_number} · ${row.product_name}`,
      })),
      pendingVariances: variances.rows.map((row) => ({
        value: row.id,
        label: `${row.order_number} · ${row.variance} kg variance`,
      })),
      signedHandovers: signedHandovers.rows.map((row) => ({
        value: row.reference,
        label: `${row.reference} · ${row.order_number}`,
      })),
      signedFinalOrders: signedFinalOrders.rows.map((row) => ({
        value: row.reference,
        label: row.reference,
      })),
      varianceRecords: varianceRecords.rows.map((row) => ({
        value: row.id,
        label: `${row.order_number} · ${row.variance} kg`,
      })),
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      products: [], bays: [], containerTypes: [], containers: [], sessionContainers: {},
      openOrders: [], productionOrders: [], openSessions: [], shifts: [],
      qcPendingOrders: [], pendingVariances: [],
      signedHandovers: [], signedFinalOrders: [], varianceRecords: [],
    };
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return {
      products: [], bays: [], containerTypes: [], containers: [], sessionContainers: {},
      openOrders: [], productionOrders: [], openSessions: [], shifts: [],
      qcPendingOrders: [], pendingVariances: [],
      signedHandovers: [], signedFinalOrders: [], varianceRecords: [],
    };
  }
  const [products, bays, containerTypes, containers, orders, sessions, shifts, qcPending, variances, signedHandovers, signedFinalOrders, varianceRecords] = await Promise.all([
    supabase.from("products").select("name").eq("active", true).order("name"),
    supabase.from("warehouse_bays").select("bay_number,name").eq("active", true).order("bay_number"),
    supabase.from("container_types").select("code,name").eq("active", true).order("name"),
    supabase
      .from("inventory_containers")
      .select("container_id,current_weight_kg,status,products(name)")
      .neq("status", "QUARANTINED")
      .order("container_id"),
    supabase
      .from("job_orders")
      .select("order_number,status,products(name)")
      .not("status", "in", "(COMPLETED,CANCELLED)")
      .order("due_at"),
    supabase
      .from("production_sessions")
      .select("session_number,job_orders(order_number,products(name)),shifts(name),profiles(full_name)")
      .eq("status", "OPEN")
      .order("started_at"),
    supabase.from("shifts").select("name").eq("active", true).order("start_time"),
    supabase
      .from("final_qc_eligibility")
      .select("order_number,product_name")
      .eq("eligible", true)
      .order("order_number"),
    supabase
      .from("production_variances")
      .select("id,unexplained_variance_kg,tolerance_kg,production_sessions(job_orders(order_number))")
      .eq("approval_status", "PENDING")
      .order("created_at", { ascending: false }),
    supabase
      .from("qc_shift_signoffs")
      .select("production_sessions(session_number,job_orders(order_number))")
      .order("signed_at", { ascending: false })
      .limit(100),
    supabase
      .from("qc_final_signoffs")
      .select("job_orders(order_number)")
      .order("signed_at", { ascending: false })
      .limit(100),
    supabase
      .from("production_variances")
      .select("id,unexplained_variance_kg,production_sessions(job_orders(order_number))")
      .order("created_at", { ascending: false })
      .limit(100),
  ]);
  return {
    products: (products.data ?? []).map((row) => ({ value: row.name, label: row.name })),
    bays: (bays.data ?? []).map((row) => ({
      value: row.bay_number,
      label: `Bay ${row.bay_number} · ${row.name}`,
    })),
    containerTypes: (containerTypes.data ?? []).map((row) => ({
      value: row.code,
      label: row.name,
    })),
    containers: (containers.data ?? []).map((row) => ({
      value: row.container_id,
      label: `${row.container_id} · ${(row.products as Array<{ name: string }> | null)?.[0]?.name ?? "Unknown"} · ${row.current_weight_kg} kg (${row.status})`,
    })),
    sessionContainers: containersBySession(
      (sessions.data ?? []).map((row) => ({
        session: row.session_number,
        product:
          (row.job_orders as Array<{
            order_number: string;
            products: Array<{ name: string }> | null;
          }> | null)?.[0]?.products?.[0]?.name ?? "Unknown",
      })),
      (containers.data ?? []).map((row) => ({
        container_id: row.container_id,
        product_name:
          (row.products as Array<{ name: string }> | null)?.[0]?.name ?? "Unknown",
        current_weight_kg: String(row.current_weight_kg),
        status: row.status,
      })),
    ),
    openOrders: (orders.data ?? []).map((row) => ({
      value: row.order_number,
      label: `${row.order_number} · ${(row.products as Array<{ name: string }> | null)?.[0]?.name ?? "Unknown"}`,
    })),
    productionOrders: (orders.data ?? [])
      .filter((row) =>
        ["READY_FOR_PRODUCTION", "IN_PROGRESS"].includes(row.status) &&
        !(sessions.data ?? []).some(
          (session) =>
            (
              session.job_orders as Array<{ order_number: string }> | null
            )?.[0]?.order_number === row.order_number,
        ),
      )
      .map((row) => ({
        value: row.order_number,
        label: `${row.order_number} · ${(row.products as Array<{ name: string }> | null)?.[0]?.name ?? "Unknown"}`,
      })),
    openSessions: (sessions.data ?? []).map((row) => ({
      value: row.session_number,
      label: `${row.session_number} · ${(row.job_orders as Array<{ order_number: string }> | null)?.[0]?.order_number ?? "Unknown"} · ${(row.shifts as Array<{ name: string }> | null)?.[0]?.name ?? "Shift"} · ${(row.profiles as Array<{ full_name: string }> | null)?.[0]?.full_name ?? "QC"}`,
    })),
    shifts: (shifts.data ?? []).map((row) => ({ value: row.name, label: row.name })),
    qcPendingOrders: (qcPending.data ?? []).map((row) => ({
      value: row.order_number,
      label: `${row.order_number} · ${row.product_name ?? "Unknown"}`,
    })),
    pendingVariances: (variances.data ?? [])
      .filter(
        (row) =>
          Math.abs(Number(row.unexplained_variance_kg)) >
          Number(row.tolerance_kg),
      )
      .map((row) => ({
        value: row.id,
          label: `${(
            row.production_sessions as Array<{
              job_orders: Array<{ order_number: string }> | null;
            }> | null
          )?.[0]?.job_orders?.[0]?.order_number ?? "Unknown"} · ${row.unexplained_variance_kg} kg variance`,
      })),
    signedHandovers: (signedHandovers.data ?? []).map((row) => {
      const session = (row.production_sessions as Array<{
        session_number: string;
        job_orders: Array<{ order_number: string }> | null;
      }> | null)?.[0];
      return {
        value: session?.session_number ?? "",
        label: `${session?.session_number ?? "Unknown"} · ${session?.job_orders?.[0]?.order_number ?? "Unknown"}`,
      };
    }).filter((row) => row.value),
    signedFinalOrders: (signedFinalOrders.data ?? []).map((row) => {
      const order = (row.job_orders as Array<{ order_number: string }> | null)?.[0]?.order_number ?? "";
      return { value: order, label: order };
    }).filter((row) => row.value),
    varianceRecords: (varianceRecords.data ?? []).map((row) => ({
      value: row.id,
      label: `${(
        row.production_sessions as Array<{
          job_orders: Array<{ order_number: string }> | null;
        }> | null
      )?.[0]?.job_orders?.[0]?.order_number ?? "Unknown"} · ${row.unexplained_variance_kg} kg`,
    })),
  };
}

export function containersBySession(
  sessions: Array<{ session: string; product: string }>,
  containers: Array<{
    container_id: string;
    product_name: string;
    current_weight_kg: string;
    status: string;
  }>,
): Record<string, Array<{ value: string; label: string }>> {
  const optionsByProduct = new Map<
    string,
    Array<{ value: string; label: string }>
  >();
  for (const container of containers) {
    if (
      Number(container.current_weight_kg) <= 0 ||
      container.status === "EMPTY" ||
      container.status === "QUARANTINED"
    ) {
      continue;
    }
    const options = optionsByProduct.get(container.product_name) ?? [];
    options.push({
      value: container.container_id,
      label: `${container.container_id} · ${container.product_name} · ${container.current_weight_kg} kg`,
    });
    optionsByProduct.set(container.product_name, options);
  }

  return Object.fromEntries(
    sessions.map((session) => [
      session.session,
      optionsByProduct.get(session.product) ?? [],
    ]),
  );
}
