import { isLocalDatabaseConfigured, query } from "@/lib/db";
import {
  createSupabaseServerClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";

export async function getQcPendingCount(): Promise<number> {
  if (isLocalDatabaseConfigured()) {
    const result = await query<{ count: number }>(
      `select (
        (select count(*) from production_sessions where status = 'OPEN')
        + (select count(*) from final_qc_eligibility where eligible)
        + (select count(*) from production_variances
           where approval_status = 'PENDING'
             and abs(unexplained_variance_kg) > tolerance_kg)
      )::int count`,
    );
    return result.rows[0]?.count ?? 0;
  }
  if (!isSupabaseConfigured()) return 0;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return 0;
  const [openSessions, eligibleFinal, variances] = await Promise.all([
    supabase.from("production_sessions").select("*", { count: "exact", head: true }).eq("status", "OPEN"),
    supabase.from("final_qc_eligibility").select("*", { count: "exact", head: true }).eq("eligible", true),
    supabase.from("production_variances").select("unexplained_variance_kg,tolerance_kg").eq("approval_status", "PENDING"),
  ]);
  const pendingVarianceCount = (variances.data ?? []).filter(
    (row) =>
      Math.abs(Number(row.unexplained_variance_kg)) >
      Number(row.tolerance_kg),
  ).length;
  return (openSessions.count ?? 0) + (eligibleFinal.count ?? 0) + pendingVarianceCount;
}
