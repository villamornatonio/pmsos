import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { createImportTemplate, parseImportFile } from "./bulk-import";

describe("bulk import workbooks", () => {
  it("creates a valid inventory template and parses its normalized payload", async () => {
    const buffer = await createImportTemplate("inventory");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
    );
    const sheet = workbook.getWorksheet("Import");
    const rows: Record<string, unknown>[] = [];
    sheet!.eachRow((row) => rows.push({ values: row.values }));
    expect(rows).toHaveLength(2);

    const file = new File([new Uint8Array(buffer)], "inventory.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const parsed = await parseImportFile(file, "inventory");
    expect(parsed[0]).toMatchObject({
      container: "BIN-1001",
      product: "Beef Tendons",
      batch: "LOT-BT-0001",
      bay: "01",
      container_type: "BIN",
      weight: 50,
    });
  });

  it("creates a valid job order template with packaging JSON", async () => {
    const buffer = await createImportTemplate("job-orders");
    const file = new File([new Uint8Array(buffer)], "orders.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const parsed = await parseImportFile(file, "job-orders");
    expect(parsed[0]).toMatchObject({
      order: "JO-2026-2001",
      product: "Beef Tendons",
      required_weight: 1000,
      priority: "NORMAL",
      packaging: [],
    });
  });

  it("rejects workbooks with altered headers", async () => {
    const buffer = await createImportTemplate("inventory");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      buffer as unknown as Parameters<typeof workbook.xlsx.load>[0],
    );
    workbook.getWorksheet("Import")!.getCell("A1").value = "wrong";
    const changed = Buffer.from(await workbook.xlsx.writeBuffer());
    const file = new File([new Uint8Array(changed)], "wrong.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    await expect(parseImportFile(file, "inventory")).rejects.toThrow(
      /headers do not match/i,
    );
  });
});
