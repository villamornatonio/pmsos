import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/current-user";
import { isLocalDatabaseConfigured, withTransaction } from "@/lib/db";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  parseImportFile,
  type ImportSection,
} from "@/lib/bulk-import";

export const runtime = "nodejs";
const maxMultipartBodyBytes = 6 * 1024 * 1024;

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const contentLength = Number(request.headers.get("content-length"));
  if (
    Number.isFinite(contentLength) &&
    contentLength > maxMultipartBodyBytes
  ) {
    return NextResponse.json(
      { error: "Upload body is too large." },
      { status: 413 },
    );
  }
  try {
    const form = await request.formData();
    const section = String(form.get("section") ?? "");
    if (section !== "inventory" && section !== "job-orders") {
      throw new Error("Choose Inventory or Job Orders for bulk import.");
    }
    if (
      section === "inventory" &&
      !user.roles.some((role) => ["ADMIN", "WAREHOUSE"].includes(role))
    ) {
      return NextResponse.json({ error: "Warehouse or administrator role required." }, { status: 403 });
    }
    if (section === "job-orders" && !user.roles.includes("ADMIN")) {
      return NextResponse.json({ error: "Administrator role required." }, { status: 403 });
    }
    const file = form.get("file");
    if (!(file instanceof File)) throw new Error("Choose an .xlsx workbook.");
    const rows = await parseImportFile(file, section as ImportSection);
    const operationKey = randomUUID();
    let result: Record<string, unknown>;

    if (isLocalDatabaseConfigured()) {
      result = await withTransaction(async (client) => {
        await client.query("select set_config('app.current_user_id', $1, true)", [
          user.id,
        ]);
        const imported = await client.query<{ result: Record<string, unknown> }>(
          "select bulk_import_operational_rows($1, $2::jsonb, $3) result",
          [section, JSON.stringify(rows), operationKey],
        );
        return imported.rows[0].result;
      });
    } else {
      const supabase = await createSupabaseServerClient();
      if (!supabase) throw new Error("Supabase is not configured.");
      const { data, error } = await supabase.rpc("bulk_import_operational_rows", {
        p_section: section,
        p_rows: rows,
        p_operation_key: operationKey,
      });
      if (error) throw new Error(error.message);
      result = data as Record<string, unknown>;
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error("Bulk import failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Bulk import failed." },
      { status: 400 },
    );
  }
}
