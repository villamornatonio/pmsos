import { isLocalDatabaseConfigured, query } from "@/lib/db";
import {
  createSupabaseServerClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";

export interface JobOrderActionOptions {
  products: Array<{ value: string; label: string }>;
  qcUsers: Array<{ value: string; label: string }>;
  shifts: Array<{ value: string; label: string }>;
}

export async function getJobOrderActionOptions(): Promise<JobOrderActionOptions> {
  if (isLocalDatabaseConfigured()) {
    const [products, qcUsers, shifts] = await Promise.all([
      query<{ name: string }>(
        "select name from products where active order by name",
      ),
      query<{ email: string; full_name: string }>(
        `select distinct p.email, p.full_name
         from profiles p
         join user_roles ur on ur.user_id = p.id
         join roles r on r.id = ur.role_id
         where p.active and r.code = 'QC'
         order by p.full_name`,
      ),
      query<{ name: string }>(
        "select name from shifts where active order by start_time",
      ),
    ]);
    return {
      products: products.rows.map((row) => ({
        value: row.name,
        label: row.name,
      })),
      qcUsers: qcUsers.rows.map((row) => ({
        value: row.email,
        label: `${row.full_name} (${row.email})`,
      })),
      shifts: shifts.rows.map((row) => ({
        value: row.name,
        label: row.name,
      })),
    };
  }

  if (!isSupabaseConfigured()) return { products: [], qcUsers: [], shifts: [] };
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { products: [], qcUsers: [], shifts: [] };
  const [products, qcUsers, shifts] = await Promise.all([
    supabase.from("products").select("name").eq("active", true).order("name"),
    supabase
      .from("profiles")
      .select("email,full_name,user_roles(roles(code))")
      .eq("active", true)
      .order("full_name"),
    supabase.from("shifts").select("name").eq("active", true).order("start_time"),
  ]);
  return {
    products: (products.data ?? []).map((row) => ({
      value: row.name,
      label: row.name,
    })),
    qcUsers: (qcUsers.data ?? [])
      .filter((row) =>
        (
          row.user_roles as Array<{
            roles: Array<{ code: string }> | null;
          }>
        )?.some(
          (assignment) =>
            assignment.roles?.some((role) => role.code === "QC"),
        ),
      )
      .map((row) => ({
        value: row.email,
        label: `${row.full_name} (${row.email})`,
      })),
    shifts: (shifts.data ?? []).map((row) => ({
      value: row.name,
      label: row.name,
    })),
  };
}
