import { NextResponse } from "next/server";
import { isLocalDatabaseConfigured, withTransaction } from "@/lib/db";
import {
  createSupabaseServerClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/current-user";
import { safeSpreadsheetText } from "@/lib/spreadsheet-export";
import { setTransactionUser } from "@/lib/database-user";
import {
  enforceReportRowLimit,
  reportRowLimit,
} from "@/lib/report-limits";
import ExcelJS from "exceljs";

const sectionDefaults: Record<string, string> = {
  "job-orders": "production-by-job",
  production: "production-daily",
  warehouse: "stock-by-bay",
  inventory: "stock-by-container",
  packaging: "packaging-stock",
  "quality-control": "shift-handovers",
  users: "production-by-qc",
  settings: "inventory-movements",
  reports: "inventory-movements",
};

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const url = new URL(request.url);
  const section = url.searchParams.get("section") ?? "reports";
  const report = url.searchParams.get("report") ?? sectionDefaults[section];
  if (!report) {
    return NextResponse.json({ error: "Unknown report section." }, { status: 404 });
  }

  const from = url.searchParams.get("from") || null;
  const to = url.searchParams.get("to") || null;
  const search = url.searchParams.get("search") || null;
  const format = url.searchParams.get("format") ?? "csv";

  try {
    const rows = isLocalDatabaseConfigured()
      ? await getLocalReport(report, from, to, search, user.id)
      : await getManagedReport(report, from, to, search);
    const headers = orderedHeaders(rows);
    const attachmentName = report.replace(/[^a-z0-9_-]/gi, "-");
    if (format === "xlsx") {
      return exportWorkbook(
        report,
        attachmentName,
        rows,
        headers,
        from,
        to,
        search,
      );
    }
    const csv = [
      headers,
      ...rows.map((row) => headers.map((header) => displayValue(row[header]))),
    ]
      .map((row) => row.map(csvCell).join(","))
      .join("\n");

    return new NextResponse(`\ufeff${csv}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${attachmentName}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Report export failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Report export failed." },
      { status: 400 },
    );
  }
}

async function getLocalReport(
  report: string,
  from: string | null,
  to: string | null,
  search: string | null,
  userId: string,
) {
  return withTransaction(async (client) => {
    await setTransactionUser(client, userId);
    const result = await client.query<{ row_data: Record<string, unknown> }>(
      `select *
       from export_operational_report($1, $2::date, $3::date, $4)
       limit ${reportRowLimit + 1}`,
      [report, from, to, search],
    );
    return enforceReportRowLimit(result.rows.map((row) => row.row_data));
  });
}

async function getManagedReport(
  report: string,
  from: string | null,
  to: string | null,
  search: string | null,
) {
  if (!isSupabaseConfigured()) {
    throw new Error("A database connection is required for reports.");
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured.");
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError) throw userError;
  if (!user) throw new Error("Authentication required.");

  const { data, error } = await supabase
    .rpc("export_operational_report", {
      p_report: report,
      p_from: from,
      p_to: to,
      p_search: search,
    })
    .limit(reportRowLimit + 1);
  if (error) throw new Error(error.message);
  return enforceReportRowLimit(
    ((data ?? []) as Array<{ row_data: Record<string, unknown> }>).map(
      (row) => row.row_data,
    ),
  );
}

function csvCell(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return typeof value === "string"
    ? safeSpreadsheetText(value)
    : String(value);
}

function orderedHeaders(rows: Record<string, unknown>[]): string[] {
  return rows[0] ? Object.keys(rows[0]) : [];
}

async function exportWorkbook(
  report: string,
  attachmentName: string,
  rows: Record<string, unknown>[],
  headers: string[],
  from: string | null,
  to: string | null,
  search: string | null,
) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Forage Production OS";
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Report", {
    views: [{ state: "frozen", ySplit: 5, showGridLines: false }],
  });
  const lastColumn = Math.max(1, headers.length);
  if (lastColumn > 1) sheet.mergeCells(1, 1, 1, lastColumn);
  sheet.getCell(1, 1).value = reportLabel(report);
  sheet.getCell(1, 1).font = {
    name: "Aptos Display",
    size: 20,
    bold: true,
    color: { argb: "FF173C34" },
  };
  sheet.getRow(1).height = 31;
  if (lastColumn > 1) sheet.mergeCells(2, 1, 2, lastColumn);
  sheet.getCell(2, 1).value = `Generated ${new Intl.DateTimeFormat("en-NZ", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Pacific/Auckland",
  }).format(new Date())} · ${from ?? "All dates"} to ${to ?? "current"}`;
  sheet.getCell(2, 1).font = { color: { argb: "FF68756F" }, italic: true };
  if (lastColumn > 1) sheet.mergeCells(3, 1, 3, lastColumn);
  sheet.getCell(3, 1).value = `${rows.length} records${search ? ` · Search: ${search}` : ""}`;
  sheet.getCell(3, 1).font = { color: { argb: "FF08785D" }, bold: true };
  const headerRow = sheet.getRow(5);
  headers.forEach((header, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = header;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { vertical: "middle" };
  });
  headerRow.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF08785D" },
  };
  headerRow.height = 26;
  rows.forEach((row, rowIndex) => {
    const excelRow = sheet.getRow(rowIndex + 6);
    headers.forEach((header, columnIndex) => {
      const cell = excelRow.getCell(columnIndex + 1);
      cell.value = displayValue(row[header]);
      cell.alignment = { vertical: "middle", wrapText: true };
      if (rowIndex % 2 === 1) {
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFF4F8F6" },
        };
      }
    });
    excelRow.height = 23;
  });
  headers.forEach((header, index) => {
    const values = rows.map((row) => displayValue(row[header]));
    sheet.getColumn(index + 1).width = Math.max(
      14,
      Math.min(36, Math.max(header.length, ...values.map((value) => value.length)) + 3),
    );
  });
  sheet.autoFilter = headers.length
    ? {
        from: { row: 5, column: 1 },
        to: { row: Math.max(5, rows.length + 5), column: headers.length },
      }
    : undefined;
  sheet.pageSetup = {
    orientation: "landscape",
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${attachmentName}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}

function reportLabel(report: string): string {
  return report
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}
