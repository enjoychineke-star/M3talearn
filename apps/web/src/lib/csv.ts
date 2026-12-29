/**
 * A spreadsheet runs a cell that starts with = + - @ as a formula, and anyone can register under a name like that.
 * Such text gets a leading apostrophe, which makes the spreadsheet show it as plain text.
 */
function cell(value: string | number): string {
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Starts with a byte-order mark so that Excel reads accents correctly. */
export const toCsv = (columns: string[], rows: (string | number)[][]): string => `\ufeff${[columns, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
