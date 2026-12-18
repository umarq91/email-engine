/**
 * CSV export helpers. Cells that a spreadsheet would treat as formulas are prefixed with a
 * single quote (OWASP "CSV injection" guidance), then RFC 4180 quoting is applied.
 */

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

export function neutralizeFormula(value: string): string {
  return FORMULA_PREFIX.test(value) ? `'${value}` : value;
}

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = neutralizeFormula(String(value));
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsvRow(cells: unknown[]): string {
  return cells.map(escapeCsvCell).join(",");
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [toCsvRow(header), ...rows.map(toCsvRow)].join("\r\n") + "\r\n";
}
