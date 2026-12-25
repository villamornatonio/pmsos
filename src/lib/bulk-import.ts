import ExcelJS from "exceljs";

export type ImportSection = "inventory" | "job-orders";

export const importHeaders: Record<ImportSection, string[]> = {
  inventory: [
    "container",
    "product",
    "batch",
    "bay",
    "container_type",
    "weight_kg",
    "received_at",
    "notes",
  ],
  "job-orders": [
    "order_number",
    "customer",
    "product",
    "required_weight_kg",
    "priority",
    "planned_start_at",
    "due_at",
    "weight_per_box_kg",
    "boxes_per_pallet",
    "packaging_requirements",
    "instructions",
    "notes",
  ],
};

export async function parseImportFile(
  file: File,
  section: ImportSection,
): Promise<Record<string, unknown>[]> {
  if (file.size === 0) throw new Error("The selected workbook is empty.");
  if (file.size > 5 * 1024 * 1024) {
    throw new Error("Workbook must be smaller than 5 MB.");
  }
  if (!file.name.toLowerCase().endsWith(".xlsx")) {
    throw new Error("Please upload an .xlsx workbook created from the template.");
  }
  const workbook = new ExcelJS.Workbook();
  const workbookBuffer = Buffer.from(await file.arrayBuffer());
  await workbook.xlsx.load(
    workbookBuffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
  );
  const sheet = workbook.getWorksheet("Import");
  if (!sheet) throw new Error('Workbook must contain an "Import" worksheet.');

  const headers = importHeaders[section];
  const actualHeaders = headers.map(
    (_, index) => String(sheet.getRow(1).getCell(index + 1).value ?? "").trim(),
  );
  if (actualHeaders.join("|") !== headers.join("|")) {
    throw new Error(
      `Worksheet headers do not match the template. Expected: ${headers.join(", ")}`,
    );
  }

  const rows: Record<string, unknown>[] = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const values = headers.map((_, index) =>
      normalizeCell(row.getCell(index + 1).value),
    );
    if (values.every((value) =>
      value === undefined || value === null || value === "",
    )) {
      continue;
    }
    const source = Object.fromEntries(
      headers.map((header, index) => [
        header,
        values[index],
      ]),
    );
    rows.push(normalizeRow(section, source, rowNumber));
  }
  if (!rows.length) throw new Error("The workbook contains no data rows.");
  if (rows.length > 1000) throw new Error("Import is limited to 1000 rows.");
  return rows;
}

export async function createImportTemplate(
  section: ImportSection,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Forage Production OS";
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Import");
  const headers = importHeaders[section];
  sheet.addRow(headers);
  sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  sheet.getRow(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: "FF08785D" },
  };
  headers.forEach((header, index) => {
    sheet.getColumn(index + 1).width = Math.max(16, header.length + 3);
  });
  sheet.views = [{ state: "frozen", ySplit: 1 }];

  const guide = workbook.addWorksheet("Guide");
  guide.addRow(["Column", "Required", "Format / allowed values", "Notes"]);
  guide.getRow(1).font = { bold: true };
  guide.columns = [
    { width: 28 },
    { width: 12 },
    { width: 34 },
    { width: 70 },
  ];
  for (const [column, required, format, notes] of guideRows(section)) {
    guide.addRow([column, required, format, notes]);
  }
  guide.views = [{ state: "frozen", ySplit: 1 }];

  sheet.addRow(
    section === "inventory"
      ? ["BIN-1001", "Beef Tendons", "LOT-BT-0001", "01", "BIN", 50, "2026-12-25 06:00", "Example row - delete before import"]
      : ["JO-2026-2001", "Example Customer", "Beef Tendons", 1000, "NORMAL", "2026-12-25 06:00", "2026-12-27 16:00", 10, 32, '[]', "Packing instructions", "Example row - delete before import"],
  );

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function normalizeCell(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === "object" && "text" in value) {
    return String((value as { text: string }).text).trim();
  }
  return typeof value === "string" ? value.trim() : value;
}

function normalizeRow(
  section: ImportSection,
  source: Record<string, unknown>,
  rowNumber: number,
): Record<string, unknown> {
  if (section === "inventory") {
    required(source, "container", rowNumber);
    required(source, "product", rowNumber);
    required(source, "batch", rowNumber);
    required(source, "bay", rowNumber);
    required(source, "container_type", rowNumber);
    return {
      container: source.container,
      product: source.product,
      batch: source.batch,
      bay: source.bay,
      container_type: source.container_type,
      weight: positiveNumber(source.weight_kg, "weight_kg", rowNumber),
      processed_at: source.received_at,
      notes: source.notes,
    };
  }

  required(source, "order_number", rowNumber);
  required(source, "customer", rowNumber);
  required(source, "product", rowNumber);
  required(source, "priority", rowNumber);
  const packaging = parsePackaging(
    source.packaging_requirements,
    rowNumber,
  );
  return {
    order: source.order_number,
    customer: source.customer,
    product: source.product,
    required_weight: positiveNumber(
      source.required_weight_kg,
      "required_weight_kg",
      rowNumber,
    ),
    priority: String(source.priority).toUpperCase(),
    planned_start_at: source.planned_start_at,
    due_at: source.due_at,
    weight_per_box: positiveNumber(
      source.weight_per_box_kg,
      "weight_per_box_kg",
      rowNumber,
    ),
    boxes_per_pallet: positiveInteger(
      source.boxes_per_pallet,
      "boxes_per_pallet",
      rowNumber,
    ),
    packaging,
    instructions: source.instructions,
    notes: source.notes,
  };
}

function required(source: Record<string, unknown>, column: string, row: number) {
  if (source[column] === undefined || source[column] === null || String(source[column]).trim() === "") {
    throw new Error(`Row ${row}: ${column} is required.`);
  }
}

function positiveNumber(value: unknown, column: string, row: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Row ${row}: ${column} must be greater than zero.`);
  }
  return parsed;
}

function positiveInteger(value: unknown, column: string, row: number): number {
  const parsed = positiveNumber(value, column, row);
  if (!Number.isInteger(parsed)) {
    throw new Error(`Row ${row}: ${column} must be a whole number.`);
  }
  return parsed;
}

function parsePackaging(value: unknown, row: number): unknown[] {
  if (value === undefined || value === null || String(value).trim() === "") return [];
  try {
    const parsed = JSON.parse(String(value));
    if (!Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    throw new Error(
      `Row ${row}: packaging_requirements must be a JSON array, for example [{"sku":"PKG-CRT-10","quantity":100,"mandatory":true}].`,
    );
  }
}

function guideRows(section: ImportSection) {
  if (section === "inventory") {
    return [
      ["container", "Yes", "Unique container ID", "Example: BIN-1001 or BOX-2001"],
      ["product", "Yes", "Exact active product name", "Use the Product name shown in Settings"],
      ["batch", "Yes", "Unique or existing batch/lot number", "Existing batch is reused for the same product"],
      ["bay", "Yes", "Bay number or exact bay name", "Example: 01"],
      ["container_type", "Yes", "BIN, BOX or active custom code", "Use configured container type code"],
      ["weight_kg", "Yes", "Positive number", "Example: 50 or 12.375"],
      ["received_at", "No", "Excel date/time or ISO date", "Defaults to current time"],
      ["notes", "No", "Text", "Optional receiving note"],
    ];
  }
  return [
    ["order_number", "Yes", "Unique job order number", "Example: JO-2026-2001"],
    ["customer", "Yes", "Text", "Customer or destination"],
    ["product", "Yes", "Exact active product name", "Use the Product name shown in Settings"],
    ["required_weight_kg", "Yes", "Positive number", "Required production kilograms"],
    ["priority", "Yes", "LOW, NORMAL, HIGH or URGENT", "Case-insensitive in the importer"],
    ["planned_start_at", "No", "Excel date/time or ISO date", "Defaults to current time"],
    ["due_at", "No", "Excel date/time or ISO date", "Defaults to two days from now"],
    ["weight_per_box_kg", "Yes", "Positive number", "Example: 10"],
    ["boxes_per_pallet", "Yes", "Positive whole number", "Example: 32"],
    ["packaging_requirements", "No", 'JSON array', '[{"sku":"PKG-CRT-10","quantity":100,"mandatory":true}]'],
    ["instructions", "No", "Text", "Production instructions"],
    ["notes", "No", "Text", "Additional notes"],
  ];
}
