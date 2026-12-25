// What the rule-based report and the budget simulation share: constants, SQL, and formatting.
import { TODAY } from "../config.ts";

// Thresholds and capacity figures that are not in the databases, each with its source id.
export const MIN_CONTRIBUTION_PCT = 10; // STR-02
export const SLA_TARGET_PCT = 90; // OPS-02
export const MONTHLY_CAPACITY = 15_800; // OPS-01
export const OVERTIME_PCT = 5; // OPS-03
export const BUDGET_INCREASE_PCT = 30; // the question itself

export const CURRENT_MONTH = TODAY.slice(0, 7);
export const BASE_MONTH = "2026-09";

export const SQL = {
  sales: `SELECT month, SUM(leads) AS leads, SUM(sales) AS sales, SUM(net_revenue_try) AS revenue,
  SUM(open_leads_end) AS open_leads FROM sales_monthly GROUP BY month ORDER BY month`,
  marketing: `SELECT month, SUM(spend_try) AS spend, SUM(leads) AS leads,
  SUM(attributed_sales) AS attributed_sales FROM marketing_monthly GROUP BY month ORDER BY month`,
  operations: `SELECT substr(date, 1, 7) AS month, SUM(incoming_leads) AS incoming,
  SUM(daily_capacity) AS capacity, SUM(leads_within_4h) AS within_4h
  FROM operations_daily GROUP BY month ORDER BY month`,
  finance: `SELECT metric, value FROM finance_facts WHERE metric IN ('available_cash_try',
  'forecast_collections_try', 'committed_outflows_next_month_try', 'minimum_cash_reserve_try',
  'current_marketing_budget_try', 'contribution_margin_pct')`,
};

export const number = (value: number, digits = 0) =>
  new Intl.NumberFormat("tr-TR", { maximumFractionDigits: digits }).format(value);
export const percent = (value: number, digits = 1) =>
  `${value < 0 ? "-" : ""}%${number(Math.abs(value), digits)}`;
export const monthName = (month: string) =>
  new Intl.DateTimeFormat("tr-TR", { month: "long", timeZone: "UTC" }).format(
    new Date(`${month}-01`),
  );

export const table = (header: string[], rows: string[][]) =>
  [header, header.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n");
