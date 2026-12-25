// What the tables hold, built from the package README. It describes data only, never a finding.
// Column names are in backticks; a column of another table is written `table.column`.
import companySchema from "../../../migrations/company/0001_schema.sql?raw";
import financeSchema from "../../../migrations/finance/0001_schema.sql?raw";
import type { TableName } from "../access.ts";

const CHANNELS = "`channel`: arama = search, sosyal = social, is_ortakligi = partnership.";
const PERIOD = "Data covers June-November 2026. Money is in TRY.";

const SECTIONS: Record<TableName, string> = {
  marketing_monthly: `One row per \`month\` and \`channel\`, paid channels only.
${CHANNELS}
\`spend_try\`: actual ad spend. \`leads\`: leads received in the month.
\`attributed_sales\`: the ad platform's own claim (30-day window), not CRM sales; one sale can be counted in several channels.
\`attributed_revenue_try\`: package list price of the attributed sales, before discounts and refunds.
CPL = SUM(\`spend_try\`) / SUM(\`leads\`). CAC = \`spend_try\` / \`sales_monthly.sales\` for the same scope.
Contribution after marketing = \`sales_monthly.net_revenue_try\` x margin - \`spend_try\`.
Not available: sales by platform or campaign, organic sales, LTV, marginal CAC.`,

  ads_daily: `One row per \`date\` and campaign, paid channels only. Totals equal marketing_monthly.
${CHANNELS}
\`impressions\`, \`clicks\`: ad views and clicks. \`spend_try\`: actual spend.
CTR = SUM(\`clicks\`) / SUM(\`impressions\`). CPC = SUM(\`spend_try\`) / SUM(\`clicks\`). CPL = SUM(\`spend_try\`) / SUM(\`leads\`).
Not available: sales or revenue by platform or campaign.`,

  sales_monthly: `One row per \`month\` and \`channel\`, paid channels only (CRM and lead pipeline).
${CHANNELS}
\`sales\`: the real CRM figure, deals closed in the month; the lead may have arrived earlier.
\`qualified_leads\`: marked as qualified by the sales team.
\`net_revenue_try\`: after discounts, VAT and refunds. \`refunds_try\` is already deducted from it.
\`open_leads_start\` and \`open_leads_end\` are levels: never sum them over months.
\`open_leads_start\` + \`leads\` - \`sales\` - \`lost_leads\` = \`open_leads_end\` (unresolved leads).
Conversion = \`sales\` / \`leads\` of the same month.
Contribution after marketing = \`net_revenue_try\` x margin - \`marketing_monthly.spend_try\`.
Not available: sales by campaign or platform, organic sales, conversion by the month a lead arrived, LTV.`,

  sales_daily: `One row per \`date\` and \`channel\`, paid channels only. Totals equal sales_monthly.
${CHANNELS}
\`leads\`: leads received that day. \`sales\`: CRM deals closed that day; the lead may have arrived earlier.
\`qualified_leads\`: marked as qualified by the sales team.
Not available: sales by campaign or platform, revenue by day.`,

  lost_reasons_monthly: `One row per \`month\`, \`channel\` and \`reason\`.
${CHANNELS}
\`lost_leads\`: leads closed as lost in the month; the lead may have arrived earlier.
\`reason\` values: ulasilamadi = unreachable, sadece_bilgi_aliyordu = only asking for information, fiyat = price,
rakip_tercihi = chose a competitor, daha_sonra_dusunecek = will think later, sinav_grubu_uygun_degil = exam group does not fit.`,

  call_notes: `Selected example call notes, one per row; not a statistical sample, so do not count or rate from them.
${CHANNELS}
\`outcome\`: satis = sale, kayip = lost, acik = still open. \`note\`: Turkish free text written by sales staff.`,

  operations_daily: `One row per \`date\`, paid-channel leads only.
\`incoming_leads\`: received that day. \`daily_capacity\`: how many the team can call. \`contacted_leads\`: called for the first time.
\`waiting_leads_end\`: still waiting for the first call at day end; a level: for a month use its last day, not SUM, MAX, or AVG. \`active_agents\`: sales representatives working.
\`leads_within_4h\`: leads of that day answered within 4 hours (SLA).
Occupancy = SUM(\`incoming_leads\`) / SUM(\`daily_capacity\`). Do not use \`contacted_leads\` as the numerator.
SLA rate = SUM(\`leads_within_4h\`) / SUM(\`incoming_leads\`). Averaging daily rates is wrong.
\`avg_first_response_hours\`: daily average; weight it by \`incoming_leads\` over several days.`,

  product_monthly: `One row per \`month\` and \`channel\`: new customers from paid channels.
${CHANNELS}
\`new_customers\`: won by sales closed in the month, same scope as \`sales_monthly.sales\`.
\`activated_7d\`: completed a lesson within 7 days of buying, counted as of 30 November.
Activation = SUM(\`activated_7d\`) / SUM(\`new_customers\`).
\`refunded_customers\`: refunded among that month's sales. \`support_tickets\`: opened by new customers.`,

  product_daily: `One row per \`date\` and \`channel\`, the daily form of product_monthly.
${CHANNELS}
\`new_customers\`: won that day. \`activated_7d\`: completed a lesson within 7 days, counted as of 30 November.
Activation = SUM(\`activated_7d\`) / SUM(\`new_customers\`).
\`refunded_customers\`, \`support_tickets\`: for those new customers.`,

  system_daily: `One row per \`date\`: system health.
\`uptime_pct\`: percentage points (99.9 = 99.9%). \`avg_lead_sync_delay_min\`: average minutes from web form to CRM.
\`integration_errors\`: error count. \`avg_page_load_ms\`: milliseconds. \`lost_lead_records\`: leads lost by the systems.`,

  cash_ledger: `One row per bank account movement, ordered by \`date\` and \`source_id\`.
\`direction\`: giris = money in, cikis = money out. \`amount_try\`: the amount of the movement.
\`category\`: tahsilat = collections (includes organic sales), marketing, payroll (monthly total), vendors, tax, content_licensing.
\`balance_after_try\`: bank balance after the movement; a period's closing balance is that of its last row.
Not available: collections by channel.`,

  finance_facts: `One row per \`metric\` and \`month\`; the number is in \`value\`.
Metrics: available_cash_try, minimum_cash_reserve_try, current_marketing_budget_try (monthly budget),
contribution_margin_pct (percentage points, 60 = 60%), forecast_collections_try,
committed_outflows_current_month_try, committed_outflows_next_month_try,
and per month the breakdown committed_outflow_<category>_try (marketing, payroll, vendors, tax, content_licensing).
\`month\` 2026-11 is the current month, 2026-12 the next one (forecasts and committed outflows).
Contribution after marketing = net revenue x contribution_margin_pct / 100 - marketing spend.
Not available: collections by channel.`,
};

/** The table's own CREATE statement, so an agent knows every column name. */
function schemaOf(table: TableName): string {
  const statement = new RegExp(`CREATE TABLE ${table} \\([^;]*;`);
  const [found] = `${companySchema}\n${financeSchema}`.match(statement) ?? [];
  if (!found) throw new Error(`No schema for ${table}`);
  return found;
}

export function dictionaryFor(tables: readonly TableName[]): string {
  const sections = tables
    .filter((table) => Object.hasOwn(SECTIONS, table))
    .map((table) => `## ${table}\n${schemaOf(table)}\n${SECTIONS[table]}`);
  return [PERIOD, ...sections].join("\n\n");
}
