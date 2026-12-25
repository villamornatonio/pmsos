export const reportRowLimit = 10_000;

export function enforceReportRowLimit<T>(rows: T[]): T[] {
  if (rows.length > reportRowLimit) {
    throw new Error(
      `Report exceeds ${reportRowLimit.toLocaleString("en-NZ")} rows. Narrow the date range or search filter.`,
    );
  }
  return rows;
}
