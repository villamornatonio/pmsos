import { describe, expect, it } from "vitest";
import { enforceReportRowLimit, reportRowLimit } from "./report-limits";

describe("report result limits", () => {
  it("preserves reports within the supported row limit", () => {
    const rows = Array.from({ length: reportRowLimit }, (_, index) => index);
    expect(enforceReportRowLimit(rows)).toBe(rows);
  });

  it("rejects oversized reports before spreadsheet generation", () => {
    const rows = Array.from({ length: reportRowLimit + 1 }, (_, index) => index);
    expect(() => enforceReportRowLimit(rows)).toThrow(
      /narrow the date range or search filter/i,
    );
  });
});
