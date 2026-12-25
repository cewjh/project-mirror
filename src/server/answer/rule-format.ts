// What the rule-based report and the budget simulation share: constants, SQL, formatting, charts.
import type { Chart } from "../../shared/chart.ts";
import { TODAY } from "../config.ts";

// Thresholds and capacity figures that are not in the databases, each with its source id.
export const MIN_CONTRIBUTION_PCT = 10; // STR-02
export const SLA_TARGET_PCT = 90; // OPS-02
export const MONTHLY_CAPACITY = 15_800; // OPS-01
export const OVERTIME_PCT = 5; // OPS-03
export const BUDGET_INCREASE_PCT = 30; // the question itself

export type Row = Record<string, string | number>;

export const CURRENT_MONTH = TODAY.slice(0, 7);
export const BASE_MONTH = "2026-09";
export const MONTHS = `('${BASE_MONTH}', '${CURRENT_MONTH}')`;

const FORM = "Hizli Form"; // campaign_name in ads_daily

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
  social: `SELECT substr(date, 1, 7) AS month,
  SUM(CASE WHEN campaign_name = '${FORM}' THEN spend_try ELSE 0 END) AS form_spend,
  SUM(CASE WHEN campaign_name = '${FORM}' THEN leads ELSE 0 END) AS form_leads,
  SUM(CASE WHEN campaign_name <> '${FORM}' THEN spend_try ELSE 0 END) AS other_spend,
  SUM(CASE WHEN campaign_name <> '${FORM}' THEN leads ELSE 0 END) AS other_leads
  FROM ads_daily WHERE channel = 'sosyal' GROUP BY month ORDER BY month`,
  socialSales: `SELECT month, SUM(leads) AS leads, SUM(sales) AS sales,
  SUM(net_revenue_try) AS revenue FROM sales_monthly
  WHERE channel = 'sosyal' AND month IN ${MONTHS} GROUP BY month ORDER BY month`,
};

export const number = (value: number, digits = 0) =>
  new Intl.NumberFormat("tr-TR", { maximumFractionDigits: digits }).format(value);
export const percent = (value: number, digits = 1) =>
  `${value < 0 ? "-" : ""}%${number(Math.abs(value), digits)}`;
export const percentOf = (part: unknown, whole: unknown) => (100 * Number(part)) / Number(whole);
export const occupancy = (leads: number) => percentOf(leads, MONTHLY_CAPACITY);
export const monthName = (month: string) =>
  new Intl.DateTimeFormat("tr-TR", { month: "long", timeZone: "UTC" }).format(
    new Date(`${month}-01`),
  );

export const table = (header: string[], rows: string[][]) =>
  [header, header.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n");

/** November's sales: the advertising platforms report one figure, the company records another. */
export const conflictChart = (attributed: number, sales: number): Chart => ({
  type: "conflict",
  title: "Kasım satışı için iki rakam var",
  figures: [
    { source: "Reklam platformu", value: number(attributed), counts: false },
    { source: "Şirket satış kaydı", value: number(sales), counts: true },
  ],
  reason:
    "Reklam platformu aynı satışı birden fazla kanalda sayabilir (veri sözlüğü). 1 Ekim'de sayma kuralını da genişletti (TEC-02).",
});

type ChainFigures = {
  leadsBefore: number;
  leadsNow: number;
  marketingLeads: number;
  formLeads: number;
  incoming: number;
  slaBefore: number;
  sla: number;
};

export const chainChart = (figures: ChainFigures): Chart => ({
  type: "chain",
  title: "Satış neden artmamış olabilir?",
  steps: [
    {
      text: `Lead Eylül'de ${number(figures.leadsBefore)}, Kasım'da ${number(figures.leadsNow)} oldu.`,
      status: "known",
    },
    ...(figures.formLeads > 0
      ? [
          {
            text: `Kasım lead'lerinin ${percent(percentOf(figures.formLeads, figures.marketingLeads), 0)} kadarı Hızlı Form'dan geldi.`,
            status: "known" as const,
          },
        ]
      : []),
    {
      text: `Ekip doluluğu ${percent(occupancy(figures.incoming), 0)}; 4 saat içinde yanıt ${percent(figures.slaBefore)} → ${percent(figures.sla)}.`,
      status: "known",
    },
    { text: "İyi lead'ler geç aranıp kaybediliyor olabilir.", status: "suspected" },
  ],
});
