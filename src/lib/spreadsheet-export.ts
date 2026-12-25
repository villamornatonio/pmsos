const spreadsheetFormulaPattern = /^[\s]*[=+\-@]/;

export function safeSpreadsheetText(value: string): string {
  return spreadsheetFormulaPattern.test(value) ? `'${value}` : value;
}
