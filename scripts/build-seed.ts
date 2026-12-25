// Reads data/source, checks it, and writes the seed migrations of the company and finance databases.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const id = z.string().min(1);
const text = z.string().min(1);
const date = z.iso.date();
const month = z.string().regex(/^\d{4}-\d{2}$/);
const channel = z.enum(["arama", "sosyal", "is_ortakligi"]);
// Strict on purpose: an empty or malformed cell must not silently become 0.
const int = z
  .string()
  .regex(/^-?\d+$/)
  .transform(Number);
const real = z
  .string()
  .regex(/^-?\d+(\.\d+)?$/)
  .transform(Number);

const monthly = { source_id: id, record_date: date, month, channel };
const daily = { source_id: id, date, channel };

const csvSchemas = {
  "pazarlama/marketing.csv": z.strictObject({
    ...monthly,
    spend_try: int,
    leads: int,
    attributed_sales: int,
    attributed_revenue_try: int,
  }),
  "pazarlama/ads_daily.csv": z.strictObject({
    ...daily,
    platform: text,
    campaign_id: text,
    campaign_name: text,
    impressions: int,
    clicks: int,
    spend_try: int,
    leads: int,
  }),
  "satis/sales.csv": z.strictObject({
    ...monthly,
    leads: int,
    qualified_leads: int,
    sales: int,
    net_revenue_try: int,
    refunds_try: int,
  }),
  "satis/pipeline_monthly.csv": z.strictObject({
    ...monthly,
    open_leads_start: int,
    new_leads: int,
    sales: int,
    lost_leads: int,
    open_leads_end: int,
  }),
  "satis/sales_daily.csv": z.strictObject({
    ...daily,
    leads: int,
    qualified_leads: int,
    sales: int,
  }),
  "satis/lost_reasons.csv": z.strictObject({ ...monthly, reason: text, lost_leads: int }),
  "satis/call_notes.csv": z.strictObject({ ...daily, outcome: text, note: text }),
  "operasyon/operations_daily.csv": z.strictObject({
    source_id: id,
    date,
    incoming_leads: int,
    daily_capacity: int,
    contacted_leads: int,
    waiting_leads_end: int,
    leads_within_4h: int,
    avg_first_response_hours: real,
    active_agents: int,
  }),
  "urun/product.csv": z.strictObject({
    ...monthly,
    new_customers: int,
    activated_7d: int,
    refunded_customers: int,
    support_tickets: int,
  }),
  "urun/product_daily.csv": z.strictObject({
    ...daily,
    new_customers: int,
    activated_7d: int,
    refunded_customers: int,
    support_tickets: int,
  }),
  "teknoloji/system_daily.csv": z.strictObject({
    source_id: id,
    date,
    uptime_pct: real,
    avg_lead_sync_delay_min: real,
    integration_errors: int,
    avg_page_load_ms: int,
    lost_lead_records: int,
  }),
  "finans/cash_ledger.csv": z.strictObject({
    source_id: id,
    date,
    category: text,
    direction: z.enum(["giris", "cikis"]),
    amount_try: int,
    balance_after_try: int,
  }),
};

// Only the numeric facts and their dates; other keys (ids, assumption texts) are not tables.
const financeSchema = z.object({
  as_of: date,
  forecast_month: month,
  available_cash_try: z.number(),
  committed_outflows_next_month_try: z.number(),
  committed_outflows_current_month_try: z.number(),
  committed_outflows_breakdown_try: z.record(month, z.record(z.string(), z.number())),
  minimum_cash_reserve_try: z.number(),
  current_marketing_budget_try: z.number(),
  contribution_margin_pct: z.number(),
  forecast_collections_try: z.number(),
});

const FINANCE_JSON = "finans/finance.json";
export const SOURCE_FILES = [...Object.keys(csvSchemas), FINANCE_JSON];

export type SourceFiles = Record<string, string>;
type Row = Record<string, string | number>;

export function readSource(dir: string): SourceFiles {
  return Object.fromEntries(
    SOURCE_FILES.map((file) => [file, readFileSync(join(dir, file), "utf8")]),
  );
}

export function parseCsv(content: string): string[][] {
  const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/);
  return lines
    .filter((line) => line !== "")
    .map((line) => {
      // A cell is either quoted (with "" for a quote) or has no comma.
      const cells = [...`,${line}`.matchAll(/,("(?:[^"]|"")*"|[^,]*)/g)];
      return cells.map(([, cell = ""]) =>
        cell.startsWith('"') ? cell.slice(1, -1).replaceAll('""', '"') : cell,
      );
    });
}

function readTable<F extends keyof typeof csvSchemas>(
  files: SourceFiles,
  file: F,
): z.output<(typeof csvSchemas)[F]>[] {
  const [header = [], ...lines] = parseCsv(files[file] ?? "");
  if (lines.length === 0) throw new Error(`${file}: no data rows`);
  return lines.map((cells, index) => {
    const where = `${file} line ${index + 2}`;
    if (cells.length !== header.length) {
      throw new Error(`${where}: ${cells.length} cells, expected ${header.length}`);
    }
    const row = Object.fromEntries(header.map((name, i) => [name, cells[i]]));
    const result = csvSchemas[file].safeParse(row);
    if (!result.success) throw new Error(`${where}: ${z.prettifyError(result.error)}`);
    return result.data as z.output<(typeof csvSchemas)[F]>;
  });
}

/** Sums the columns of the daily rows per month and channel and compares them with the monthly rows. */
function checkTotals(name: string, days: Row[], months: Row[], columns: string[]): void {
  const sums = new Map<string, number>();
  for (const row of days) {
    for (const column of columns) {
      const key = `${String(row.date).slice(0, 7)} ${row.channel} ${column}`;
      sums.set(key, (sums.get(key) ?? 0) + Number(row[column]));
    }
  }
  for (const row of months) {
    for (const column of columns) {
      const key = `${row.month} ${row.channel} ${column}`;
      if (sums.get(key) !== row[column]) {
        throw new Error(
          `${name}: ${key}: daily total ${sums.get(key)} does not match monthly total ${row[column]}`,
        );
      }
      sums.delete(key);
    }
  }
  const [extra] = sums.keys();
  if (extra) throw new Error(`${name}: ${extra}: daily rows have no monthly row`);
}

function joinSales(files: SourceFiles) {
  const pipeline = new Map(
    readTable(files, "satis/pipeline_monthly.csv").map((r) => [`${r.month} ${r.channel}`, r]),
  );
  const joined = readTable(files, "satis/sales.csv").map((sale) => {
    const key = `${sale.month} ${sale.channel}`;
    const other = pipeline.get(key);
    if (!other) throw new Error(`pipeline_monthly.csv: no row for ${key}`);
    pipeline.delete(key);
    const shared = [
      ["record_date", sale.record_date, other.record_date],
      ["leads/new_leads", sale.leads, other.new_leads],
      ["sales", sale.sales, other.sales],
    ];
    for (const [column, a, b] of shared) {
      if (a !== b) {
        throw new Error(`${key}: ${column} differs: sales.csv ${a}, pipeline_monthly.csv ${b}`);
      }
    }
    return {
      ...sale,
      pipeline_source_id: other.source_id,
      open_leads_start: other.open_leads_start,
      lost_leads: other.lost_leads,
      open_leads_end: other.open_leads_end,
    };
  });
  const [extra] = pipeline.keys();
  if (extra) throw new Error(`sales.csv: no row for ${extra}`);
  return joined;
}

function financeFacts(json: string): Row[] {
  const data = financeSchema.parse(JSON.parse(json));
  const asOf = data.as_of.slice(0, 7);
  const next = data.forecast_month;
  const fact = (metric: keyof typeof data, at: string) => ({
    metric,
    month: at,
    value: Number(data[metric]),
  });
  return [
    fact("available_cash_try", asOf),
    fact("committed_outflows_current_month_try", asOf),
    fact("committed_outflows_next_month_try", next),
    fact("minimum_cash_reserve_try", asOf),
    fact("current_marketing_budget_try", asOf),
    fact("contribution_margin_pct", asOf),
    fact("forecast_collections_try", next),
    ...Object.entries(data.committed_outflows_breakdown_try).flatMap(([at, items]) =>
      Object.entries(items).map(([category, value]) => ({
        metric: `committed_outflow_${category}_try`,
        month: at,
        value,
      })),
    ),
  ];
}

function insert(table: string, rows: Row[]): string {
  const columns = Object.keys(rows[0] ?? {});
  const literal = (value: string | number | undefined) =>
    typeof value === "number" ? String(value) : `'${String(value).replaceAll("'", "''")}'`;
  const statements: string[] = [];
  // D1 limits one statement to 100 KB; 100 of these short rows stay far below it.
  for (let start = 0; start < rows.length; start += 100) {
    const values = rows
      .slice(start, start + 100)
      .map((row) => `(${columns.map((column) => literal(row[column])).join(", ")})`);
    statements.push(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES\n${values.join(",\n")};\n`,
    );
  }
  return statements.join("");
}

export function buildSeeds(files: SourceFiles): { company: string; finance: string } {
  for (const [file, content] of Object.entries(files)) {
    if (content.includes("payroll_detail")) {
      throw new Error(`${file}: contains restricted payroll_detail; refusing to build`);
    }
  }

  const marketing = readTable(files, "pazarlama/marketing.csv");
  const ads = readTable(files, "pazarlama/ads_daily.csv");
  const sales = joinSales(files);
  const salesDaily = readTable(files, "satis/sales_daily.csv");
  const product = readTable(files, "urun/product.csv");
  const productDaily = readTable(files, "urun/product_daily.csv");

  checkTotals("ads_daily.csv", ads, marketing, ["spend_try", "leads"]);
  checkTotals("sales_daily.csv", salesDaily, sales, ["leads", "qualified_leads", "sales"]);
  checkTotals("product_daily.csv", productDaily, product, [
    "new_customers",
    "activated_7d",
    "refunded_customers",
    "support_tickets",
  ]);

  const company = [
    insert("marketing_monthly", marketing),
    insert("ads_daily", ads),
    insert("sales_monthly", sales),
    insert("sales_daily", salesDaily),
    insert("lost_reasons_monthly", readTable(files, "satis/lost_reasons.csv")),
    insert("call_notes", readTable(files, "satis/call_notes.csv")),
    insert("operations_daily", readTable(files, "operasyon/operations_daily.csv")),
    insert("product_monthly", product),
    insert("product_daily", productDaily),
    insert("system_daily", readTable(files, "teknoloji/system_daily.csv")),
  ].join("");
  const finance = [
    insert("cash_ledger", readTable(files, "finans/cash_ledger.csv")),
    insert("finance_facts", financeFacts(files[FINANCE_JSON] ?? "")),
  ].join("");
  return { company, finance };
}

export function writeSeeds(root: string): void {
  const seeds = buildSeeds(readSource(join(root, "data/source")));
  for (const [database, sql] of Object.entries(seeds)) {
    writeFileSync(join(root, "migrations", database, "0002_seed.sql"), sql);
  }
}

if (import.meta.main) {
  try {
    writeSeeds(join(import.meta.dirname, ".."));
    console.log("Seed migrations written.");
  } catch (error) {
    console.error(`Seed build failed: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
