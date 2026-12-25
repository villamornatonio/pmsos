import { isLocalDatabaseConfigured, query } from "@/lib/db";
import {
  createSupabaseServerClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";

export interface QcRecordDetail {
  sessionNumber: string;
  jobNumber: string;
  product: string;
  shift: string;
  qcName: string;
  sessionStatus: string;
  packedKg: number;
  boxes: number;
  pallets: number;
  wasteKg: number;
  varianceKg: number;
  startingWeightKg: number;
  remainingWeightKg: number;
  signedAt: string | null;
  handoverNotes: string | null;
  corrections: Array<{
    id: string;
    type: string;
    notes: string;
    requestedBy: string;
    createdAt: string;
  }>;
}

export async function getQcRecord(sessionNumber: string): Promise<QcRecordDetail | null> {
  if (isLocalDatabaseConfigured()) {
    const record = await query<{
      session_number: string;
      job_number: string;
      product: string;
      shift: string;
      qc_name: string;
      session_status: string;
      packed_kg: string;
      boxes_completed: number;
      pallets_completed: number;
      waste_kg: string;
      variance_kg: string;
      starting_weight_kg: string;
      remaining_weight_kg: string;
      signed_at: Date | null;
      handover_notes: string | null;
    }>(
      `select ps.session_number, jo.order_number job_number, p.name product,
        s.name shift, prof.full_name qc_name, ps.status session_status,
        ps.packed_kg, ps.boxes_completed, ps.pallets_completed,
        ps.waste_kg, ps.unexplained_variance_kg variance_kg,
        ps.starting_weight_kg, ps.remaining_weight_kg,
        q.signed_at, q.handover_notes
       from production_sessions ps
       join job_orders jo on jo.id = ps.job_order_id
       join products p on p.id = jo.product_id
       join shifts s on s.id = ps.shift_id
       join profiles prof on prof.id = ps.qc_user_id
       left join qc_shift_signoffs q on q.production_session_id = ps.id
       where ps.session_number = $1`,
      [sessionNumber],
    );
    const row = record.rows[0];
    if (!row) return null;
    const corrections = await query<{
      id: string;
      correction_type: string;
      correction_notes: string;
      requested_by: string;
      created_at: Date;
    }>(
      `select c.id, c.correction_type, c.correction_notes,
        prof.full_name requested_by, c.created_at
       from qc_record_corrections c
       join profiles prof on prof.id = c.requested_by
       join production_sessions ps on ps.id = c.production_session_id
       where ps.session_number = $1
       order by c.created_at desc`,
      [sessionNumber],
    );
    return mapRecord(row, corrections.rows);
  }

  if (!isSupabaseConfigured()) return null;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from("production_sessions")
    .select(
      "id,session_number,status,packed_kg,boxes_completed,pallets_completed,waste_kg,unexplained_variance_kg,starting_weight_kg,remaining_weight_kg,job_orders(order_number,products(name)),shifts(name),profiles(full_name),qc_shift_signoffs(signed_at,handover_notes),qc_record_corrections(id,correction_type,correction_notes,created_at,profiles(full_name))",
    )
    .eq("session_number", sessionNumber)
    .single();
  if (error || !data) return null;
  const job = data.job_orders as Array<{
    order_number: string;
    products: Array<{ name: string }> | null;
  }> | null;
  const signoff = data.qc_shift_signoffs as Array<{
    signed_at: string | null;
    handover_notes: string | null;
  }> | null;
  return {
    sessionNumber: data.session_number,
    jobNumber: job?.[0]?.order_number ?? "Unknown",
    product: job?.[0]?.products?.[0]?.name ?? "Unknown",
    shift: (data.shifts as Array<{ name: string }> | null)?.[0]?.name ?? "Unknown",
    qcName: (data.profiles as Array<{ full_name: string }> | null)?.[0]?.full_name ?? "Unknown",
    sessionStatus: data.status,
    packedKg: Number(data.packed_kg),
    boxes: Number(data.boxes_completed),
    pallets: Number(data.pallets_completed),
    wasteKg: Number(data.waste_kg),
    varianceKg: Number(data.unexplained_variance_kg),
    startingWeightKg: Number(data.starting_weight_kg),
    remainingWeightKg: Number(data.remaining_weight_kg),
    signedAt: signoff?.[0]?.signed_at ?? null,
    handoverNotes: signoff?.[0]?.handover_notes ?? null,
    corrections: (
      data.qc_record_corrections as Array<{
        id: string;
        correction_type: string;
        correction_notes: string;
        created_at: string;
        profiles: Array<{ full_name: string }> | null;
      }> | null
    )?.map((correction) => ({
      id: correction.id,
      type: correction.correction_type,
      notes: correction.correction_notes,
      requestedBy: correction.profiles?.[0]?.full_name ?? "Unknown",
      createdAt: correction.created_at,
    })) ?? [],
  };
}

function mapRecord(
  row: {
    session_number: string;
    job_number: string;
    product: string;
    shift: string;
    qc_name: string;
    session_status: string;
    packed_kg: string;
    boxes_completed: number;
    pallets_completed: number;
    waste_kg: string;
    variance_kg: string;
    starting_weight_kg: string;
    remaining_weight_kg: string;
    signed_at: Date | null;
    handover_notes: string | null;
  },
  corrections: Array<{
    id: string;
    correction_type: string;
    correction_notes: string;
    requested_by: string;
    created_at: Date;
  }>,
): QcRecordDetail {
  return {
    sessionNumber: row.session_number,
    jobNumber: row.job_number,
    product: row.product,
    shift: row.shift,
    qcName: row.qc_name,
    sessionStatus: row.session_status,
    packedKg: Number(row.packed_kg),
    boxes: Number(row.boxes_completed),
    pallets: Number(row.pallets_completed),
    wasteKg: Number(row.waste_kg),
    varianceKg: Number(row.variance_kg),
    startingWeightKg: Number(row.starting_weight_kg),
    remainingWeightKg: Number(row.remaining_weight_kg),
    signedAt: row.signed_at?.toISOString() ?? null,
    handoverNotes: row.handover_notes,
    corrections: corrections.map((correction) => ({
      id: correction.id,
      type: correction.correction_type,
      notes: correction.correction_notes,
      requestedBy: correction.requested_by,
      createdAt: correction.created_at.toISOString(),
    })),
  };
}
