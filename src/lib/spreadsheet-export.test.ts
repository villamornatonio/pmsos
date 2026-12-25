import { describe, expect, it } from "vitest";
import { safeSpreadsheetText } from "@/lib/spreadsheet-export";

describe("safeSpreadsheetText", () => {
  it.each([
    ["=HYPERLINK(\"https://attacker.invalid\")", "'=HYPERLINK(\"https://attacker.invalid\")"],
    [" +SUM(1,2)", "' +SUM(1,2)"],
    ["-1+2", "'-1+2"],
    ["\t@SUM(1)", "'\t@SUM(1)"],
  ])("neutralizes a spreadsheet formula in %j", (value, expected) => {
    expect(safeSpreadsheetText(value)).toBe(expected);
  });

  it("preserves ordinary text and internal formula characters", () => {
    expect(safeSpreadsheetText("Product = premium")).toBe("Product = premium");
    expect(safeSpreadsheetText("Ordinary text")).toBe("Ordinary text");
  });
});
