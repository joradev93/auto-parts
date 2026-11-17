// Imports a dealer stock file (.xlsx) as a full snapshot of that dealer's stock.
//
//   npm run import:dealer -- --dealer AUTOGO --file AUTOGO.xlsx [--name "AutoGo"] [--dry-run]
//
// - products are shared across dealers, keyed by (brand, normalized code)
// - offers (dealer stock + price) are upserted for every item in the file
// - offers of this dealer that are NOT in the file get qty = 0
import { parseArgs } from 'node:util';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../src/db.ts';
import { readStockXlsx, type StockColumns } from '../src/import/read-xlsx.ts';
import { prepareStockRows, type StockItem } from '../src/import/stock-rows.ts';

// Column headers of the AUTOGO export. Other dealers will get their own mapping.
const AUTOGO_COLUMNS: StockColumns = {
  brand: 'BRAND',
  code: 'OEM', // mostly aftermarket article numbers, not real OEM codes
  title: 'PART TYPE',
  qty: 'COUNT',
  price: 'RATE',
};

const BATCH_SIZE = 500;

const { values: args } = parseArgs({
  options: {
    dealer: { type: 'string' },
    file: { type: 'string' },
    name: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
  },
});
if (!args.dealer || !args.file) {
  console.error('Usage: npm run import:dealer -- --dealer CODE --file path.xlsx [--name "Dealer name"] [--dry-run]');
  process.exit(1);
}
const dealerCode = args.dealer.trim().toUpperCase();

const rawRows = await readStockXlsx(args.file, AUTOGO_COLUMNS);
const { items, skipped, merged } = prepareStockRows(rawRows);

console.log(`Read ${rawRows.length} rows from ${args.file}: ${items.length} unique items.`);
for (const s of skipped) console.warn(`  skipped row ${s.line}: ${s.reason}`);
for (const m of merged) {
  console.warn(`  merged rows ${m.lines.join(', ')} -> ${m.brand} ${m.codeNorm} (qty ${m.qty}, price ${m.priceAmd})`);
}

if (items.length === 0) {
  // Never treat an empty/broken file as "dealer has nothing in stock".
  console.error('No valid items in file, nothing imported.');
  process.exit(1);
}
if (args['dry-run']) {
  console.log('Dry run: database not changed.');
  process.exit(0);
}

function chunks<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// DATETIME has no fractional seconds and MySQL rounds them, so drop ms to keep
// "rows from this import" comparable by exact value.
const syncedAt = new Date(Math.floor(Date.now() / 1000) * 1000);

const conn = await pool.getConnection();
try {
  await conn.beginTransaction();

  const [dealerRes] = await conn.query<ResultSetHeader>(
    `INSERT INTO dealers (code, name) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`,
    [dealerCode, args.name ?? dealerCode],
  );
  const dealerId = dealerRes.insertId;

  for (const batch of chunks(items, BATCH_SIZE)) {
    // Keep the first description we ever saw for a product.
    await conn.query(
      `INSERT INTO products (brand, code_norm, code_raw, description) VALUES ? AS new
       ON DUPLICATE KEY UPDATE description = COALESCE(products.description, new.description)`,
      [batch.map((i) => [i.brand, i.codeNorm, i.codeRaw, i.title])],
    );

    const [idRows] = await conn.query<RowDataPacket[]>(
      'SELECT id, brand, code_norm FROM products WHERE (brand, code_norm) IN (?)',
      [batch.map((i) => [i.brand, i.codeNorm])],
    );
    const idByKey = new Map(idRows.map((r) => [`${r.brand}|${r.code_norm}`, r.id as number]));
    const productId = (i: StockItem) => {
      const id = idByKey.get(`${i.brand}|${i.codeNorm}`);
      if (id === undefined) throw new Error(`Product id not found for ${i.brand} ${i.codeNorm}`);
      return id;
    };

    await conn.query(
      `INSERT INTO offers (dealer_id, product_id, qty, price_amd, dealer_title, synced_at) VALUES ? AS new
       ON DUPLICATE KEY UPDATE qty = new.qty, price_amd = new.price_amd,
         dealer_title = new.dealer_title, synced_at = new.synced_at`,
      [batch.map((i) => [dealerId, productId(i), i.qty, i.priceAmd, i.title, syncedAt])],
    );
  }

  const [staleRes] = await conn.query<ResultSetHeader>(
    'UPDATE offers SET qty = 0 WHERE dealer_id = ? AND synced_at <> ? AND qty > 0',
    [dealerId, syncedAt],
  );

  await conn.commit();
  console.log(
    `Imported dealer ${dealerCode} (id ${dealerId}): ${items.length} offers upserted, ` +
      `${staleRes.affectedRows} offers not in file set to qty 0.`,
  );
} catch (err) {
  await conn.rollback();
  throw err;
} finally {
  conn.release();
  await pool.end();
}
