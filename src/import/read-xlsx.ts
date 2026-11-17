import ExcelJS from 'exceljs';
import type { RawStockRow } from './stock-rows.ts';

/** Header names (as written in the dealer file) for each field we need. */
export interface StockColumns {
  brand: string;
  code: string;
  title: string;
  qty: string;
  price: string;
}

const HEADER_SEARCH_ROWS = 10;

/** Converts an exceljs cell value (rich text, formula, hyperlink...) to a plain value. */
function plain(value: ExcelJS.CellValue): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object' || value instanceof Date) return value;
  if ('richText' in value) return value.richText.map((p) => p.text).join('');
  if ('result' in value) return value.result ?? null; // formula
  if ('text' in value) return value.text; // hyperlink
  if ('error' in value) return null;
  return null;
}

const headerKey = (v: unknown) => String(v ?? '').trim().toUpperCase();

/**
 * Reads the first worksheet of a dealer .xlsx stock file. The header row is
 * found by name (within the first rows), so extra empty columns or title rows
 * above the table do not matter.
 */
export async function readStockXlsx(file: string, columns: StockColumns): Promise<RawStockRow[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error(`${file}: no worksheets`);

  const wanted = Object.entries(columns) as [keyof StockColumns, string][];
  let headerRow = 0;
  const colIndex = {} as Record<keyof StockColumns, number>;

  for (let r = 1; r <= Math.min(HEADER_SEARCH_ROWS, ws.rowCount) && !headerRow; r++) {
    const found = new Map<string, number>();
    ws.getRow(r).eachCell((cell, col) => found.set(headerKey(plain(cell.value)), col));
    if (wanted.every(([, name]) => found.has(headerKey(name)))) {
      headerRow = r;
      for (const [field, name] of wanted) colIndex[field] = found.get(headerKey(name))!;
    }
  }
  if (!headerRow) {
    const names = wanted.map(([, n]) => n).join(', ');
    throw new Error(`${file}: header row with columns [${names}] not found in first ${HEADER_SEARCH_ROWS} rows`);
  }

  const rows: RawStockRow[] = [];
  ws.eachRow((row, line) => {
    if (line <= headerRow) return;
    const get = (field: keyof StockColumns) => plain(row.getCell(colIndex[field]).value);
    const raw: RawStockRow = {
      line,
      brand: get('brand'),
      code: get('code'),
      title: get('title'),
      qty: get('qty'),
      price: get('price'),
    };
    const isEmpty = [raw.brand, raw.code, raw.title, raw.qty, raw.price].every(
      (v) => v === null || String(v).trim() === '',
    );
    if (!isEmpty) rows.push(raw);
  });
  return rows;
}
