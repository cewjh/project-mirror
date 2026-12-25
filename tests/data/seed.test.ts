import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { buildSeeds, readSource } from "../../scripts/build-seed.ts";
import { loadDatabase, root } from "./load.ts";

const source = join(root, "data/source");
const seeds = buildSeeds(readSource(source));
const company = loadDatabase("company", seeds.company);
const finance = loadDatabase("finance", seeds.finance);

const tables: [typeof company, string, string][] = [
  [company, "marketing_monthly", "pazarlama/marketing.csv"],
  [company, "ads_daily", "pazarlama/ads_daily.csv"],
  [company, "sales_monthly", "satis/sales.csv"],
  [company, "sales_monthly", "satis/pipeline_monthly.csv"],
  [company, "sales_daily", "satis/sales_daily.csv"],
  [company, "lost_reasons_monthly", "satis/lost_reasons.csv"],
  [company, "call_notes", "satis/call_notes.csv"],
  [company, "operations_daily", "operasyon/operations_daily.csv"],
  [company, "product_monthly", "urun/product.csv"],
  [company, "product_daily", "urun/product_daily.csv"],
  [company, "system_daily", "teknoloji/system_daily.csv"],
  [finance, "cash_ledger", "finans/cash_ledger.csv"],
];

test.each(tables)("%#: %s holds every source row", (db, table, file) => {
  const lines = readFileSync(join(source, file), "utf8").trimEnd().split("\n");
  expect(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: lines.length - 1 });
});

test("finance_facts holds the 7 scalar facts and the 10 breakdown items", () => {
  expect(finance.prepare("SELECT COUNT(*) AS n FROM finance_facts").get()).toEqual({ n: 17 });
  const december = finance.prepare(
    "SELECT value FROM finance_facts WHERE metric = ? AND month = '2026-12'",
  );
  expect(december.get("committed_outflow_marketing_try")).toEqual({ value: 2400000 });
  expect(december.get("forecast_collections_try")).toEqual({ value: 5686000 });
});

test.each([
  ["ads_daily", "marketing_monthly", ["spend_try", "leads"]],
  ["sales_daily", "sales_monthly", ["leads", "qualified_leads", "sales"]],
  [
    "product_daily",
    "product_monthly",
    ["new_customers", "activated_7d", "refunded_customers", "support_tickets"],
  ],
])("%s totals equal %s", (days, months, columns) => {
  const sums = columns.map((column) => `SUM(${column}) AS ${column}`).join(", ");
  const fromDays = `SELECT substr(date, 1, 7) AS month, channel, ${sums} FROM ${days} GROUP BY 1, 2`;
  const fromMonths = `SELECT month, channel, ${columns.join(", ")} FROM ${months}`;
  const order = "ORDER BY month, channel";
  const rows = company.prepare(`${fromMonths} ${order}`).all();
  expect(rows).toHaveLength(18);
  expect(company.prepare(`${fromDays} ${order}`).all()).toEqual(rows);
});

// Literal figures from the plan, computed from the source files independently of the build.
test.each([
  ["2026-09", 2000926, 10003, 1202, 1383, 4808078],
  ["2026-11", 2405625, 15031, 1198, 1707, 4786863],
])("key figures of %s", (month, spend, leads, sales, attributed, revenue) => {
  const marketing = company.prepare(
    `SELECT SUM(spend_try) AS spend, SUM(leads) AS leads, SUM(attributed_sales) AS attributed
     FROM marketing_monthly WHERE month = ?`,
  );
  const crm = company.prepare(
    "SELECT SUM(sales) AS sales, SUM(net_revenue_try) AS revenue FROM sales_monthly WHERE month = ?",
  );
  expect(marketing.get(month)).toEqual({ spend, leads, attributed });
  expect(crm.get(month)).toEqual({ sales, revenue });
});

test("November occupancy and SLA rate", () => {
  const row = company
    .prepare(
      `SELECT ROUND(100.0 * SUM(incoming_leads) / SUM(daily_capacity), 1) AS occupancy,
              ROUND(100.0 * SUM(leads_within_4h) / SUM(incoming_leads), 1) AS sla
       FROM operations_daily WHERE date LIKE '2026-11-%'`,
    )
    .get();
  expect(row).toEqual({ occupancy: 95.1, sla: 70.6 });
});

test("quoted notes keep their commas", () => {
  const row = company.prepare("SELECT note FROM call_notes WHERE source_id = 'CAL-0002'").get();
  expect(row).toEqual({ note: "Fiyatı yüksek buldu, kampanya olursa aranmak istiyor." });
});
