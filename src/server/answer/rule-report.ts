// The "Kural tabanlı rapor": key figures and threshold checks from fixed SQL, without a model.
// It states facts and checks only. The user-facing text is Turkish.
import type { UIMessageStreamWriter } from "ai";
import type { AskMessage } from "../../shared/ask.ts";
import { type DatabaseName, databasesFor, dataOf, type Expert, type Role } from "../access.ts";
import { NEXT_MONTH, TODAY } from "../config.ts";
import { notesForSql } from "../data/freshness-notes.ts";
import { queryDb } from "../data/query-db.ts";
import type { ReadyQuestionId } from "./ready-questions.ts";

/** `finance` is read only for roles with finance access. */
export type Databases = Record<DatabaseName, D1Database>;
type Writer = UIMessageStreamWriter<AskMessage>;
type Row = Record<string, string | number>;

// Thresholds and capacity figures that are not in the databases, each with its source id.
const MIN_CONTRIBUTION_PCT = 10; // STR-02
const SLA_TARGET_PCT = 90; // OPS-02
const MONTHLY_CAPACITY = 15_800; // OPS-01
const OVERTIME_PCT = 5; // OPS-03
const BUDGET_INCREASE_PCT = 30; // the question itself

const CURRENT_MONTH = TODAY.slice(0, 7);
const BASE_MONTH = "2026-09";

const SQL = {
  sales: `SELECT month, SUM(leads) AS leads, SUM(sales) AS sales, SUM(net_revenue_try) AS revenue,
  SUM(open_leads_end) AS open_leads FROM sales_monthly GROUP BY month ORDER BY month`,
  salesByChannel: `SELECT channel, SUM(leads) AS leads, SUM(sales) AS sales FROM sales_monthly
  WHERE month = '${CURRENT_MONTH}' GROUP BY channel ORDER BY channel`,
  marketing: `SELECT month, SUM(spend_try) AS spend, SUM(leads) AS leads,
  SUM(attributed_sales) AS attributed_sales FROM marketing_monthly GROUP BY month ORDER BY month`,
  lostReasons: `SELECT reason,
  SUM(CASE WHEN month = '${BASE_MONTH}' THEN lost_leads ELSE 0 END) AS base,
  SUM(CASE WHEN month = '${CURRENT_MONTH}' THEN lost_leads ELSE 0 END) AS current
  FROM lost_reasons_monthly GROUP BY reason ORDER BY current DESC`,
  operations: `SELECT substr(date, 1, 7) AS month, SUM(incoming_leads) AS incoming,
  SUM(daily_capacity) AS capacity, SUM(leads_within_4h) AS within_4h
  FROM operations_daily GROUP BY month ORDER BY month`,
  finance: `SELECT metric, value FROM finance_facts WHERE metric IN ('available_cash_try',
  'forecast_collections_try', 'committed_outflows_next_month_try', 'minimum_cash_reserve_try',
  'current_marketing_budget_try', 'contribution_margin_pct')`,
};

const number = (value: number, digits = 0) =>
  new Intl.NumberFormat("tr-TR", { maximumFractionDigits: digits }).format(value);
const percent = (value: number, digits = 1) =>
  `${value < 0 ? "-" : ""}%${number(Math.abs(value), digits)}`;
const monthName = (month: string) =>
  new Intl.DateTimeFormat("tr-TR", { month: "long", timeZone: "UTC" }).format(
    new Date(`${month}-01`),
  );

const table = (header: string[], rows: string[][]) =>
  [header, header.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n");

const CHANNELS: Record<string, string> = {
  arama: "Arama",
  sosyal: "Sosyal",
  is_ortakligi: "İş ortaklığı",
};
const REASONS: Record<string, string> = {
  ulasilamadi: "Ulaşılamadı",
  sadece_bilgi_aliyordu: "Sadece bilgi alıyordu",
  fiyat: "Fiyat",
  rakip_tercihi: "Rakip tercihi",
  daha_sonra_dusunecek: "Daha sonra düşünecek",
  sinav_grubu_uygun_degil: "Sınav grubu uygun değil",
};

type Check = [control: string, value: string, limit: string, met: boolean];

/** Runs the fixed queries and streams each one as a step with its evidence. */
function createRunner(databases: Databases, writer: Writer) {
  let count = 0;
  return async (agent: Expert, database: DatabaseName, sql: string, purpose: string) => {
    const id = `rule-${++count}`;
    const step = { id, agent, purpose };
    writer.write({ type: "data-step", id, data: { ...step, status: "running" } });
    const result = await queryDb(databases[database], sql);
    if ("error" in result) {
      writer.write({ type: "data-step", id, data: { ...step, status: "failed" } });
      throw new Error(result.error);
    }
    const notes = notesForSql(sql, dataOf(agent).tables, result.rows.flat());
    const rowCount = result.rows.length;
    const evidence = { id, agent, kind: "query" as const, sql, rowCount, notes };
    writer.write({ type: "data-evidence", id, data: evidence });
    writer.write({ type: "data-step", id, data: { ...step, status: "done" } });
    return result.rows.map(
      (row) => Object.fromEntries(result.columns.map((column, i) => [column, row[i]])) as Row,
    );
  };
}

type Run = ReturnType<typeof createRunner>;
type Report = { sections: string[]; checks: Check[] };

async function salesSection(run: Run, report: Report) {
  const rows = await run("sales", "company", SQL.sales, "Satış sonuçlarını aylara göre okuyor");
  const open = Number(rows.find((row) => row.month === CURRENT_MONTH)?.open_leads);
  report.sections.push(
    `### Satış (CRM, ücretli kanallar)\n\n${table(
      ["Ay", "Lead", "Satış", "Net gelir (TL)"],
      rows.map((row) => [
        monthName(String(row.month)),
        number(Number(row.leads)),
        number(Number(row.sales)),
        number(Number(row.revenue)),
      ]),
    )}\n\n${monthName(CURRENT_MONTH)} sonunda ${number(open)} lead hâlâ açık; bu ayın sonuçları değişebilir.`,
  );
  return new Map(rows.map((row) => [String(row.month), row]));
}

async function marketingSection(run: Run, report: Report) {
  const sql = SQL.marketing;
  const rows = await run("marketing", "company", sql, "Reklam harcaması ve leadleri okuyor");
  report.sections.push(
    `### Pazarlama\n\n${table(
      ["Ay", "Harcama (TL)", "Lead", "Lead maliyeti (TL)", "Atıflı satış"],
      rows.map((row) => [
        monthName(String(row.month)),
        number(Number(row.spend)),
        number(Number(row.leads)),
        number(Number(row.spend) / Number(row.leads)),
        number(Number(row.attributed_sales)),
      ]),
    )}\n\nAtıflı satış reklam platformunun beyanıdır, CRM satışı değildir. 1 Ekim 2026'dan itibaren görüntüleme sonrası satışlar da sayılıyor (TEC-02).`,
  );
  return new Map(rows.map((row) => [String(row.month), row]));
}

async function operationsSection(run: Run, report: Report) {
  const sql = SQL.operations;
  const rows = await run("operations", "company", sql, "Doluluk ve yanıt süresini hesaplıyor");
  report.sections.push(
    `### Operasyon\n\n${table(
      ["Ay", "Gelen lead", "Kapasite", "Doluluk", "4 saat içinde yanıt (SLA)"],
      rows.map((row) => [
        monthName(String(row.month)),
        number(Number(row.incoming)),
        number(Number(row.capacity)),
        percent((100 * Number(row.incoming)) / Number(row.capacity)),
        percent((100 * Number(row.within_4h)) / Number(row.incoming)),
      ]),
    )}\n\nAylık azami işleme kapasitesi ${number(MONTHLY_CAPACITY)} lead (OPS-01). Geçici fazla mesai en fazla %${OVERTIME_PCT} ekler; onaylı yeni kadro yok (OPS-03).`,
  );
  const current = rows.find((row) => row.month === CURRENT_MONTH);
  const sla = (100 * Number(current?.within_4h)) / Number(current?.incoming);
  report.checks.push([
    `${monthName(CURRENT_MONTH)} SLA uyumu (OPS-02)`,
    percent(sla),
    `en az %${SLA_TARGET_PCT}`,
    sla >= SLA_TARGET_PCT,
  ]);
}

type Scenario = { label: string; budget: number };

/** Next month's leads if the cost per lead stays at the current month's level. */
function leadScenarios(marketing: Map<string, Row>, scenarios: Scenario[], report: Report) {
  const current = marketing.get(CURRENT_MONTH);
  const costPerLead = Number(current?.spend) / Number(current?.leads);
  const rows = scenarios.map(({ label, budget }) => {
    const leads = budget / costPerLead;
    report.checks.push([
      `${monthName(NEXT_MONTH)} lead sayısı, ${label}`,
      `yaklaşık ${number(leads)}`,
      `en fazla ${number(MONTHLY_CAPACITY)} (OPS-01)`,
      leads <= MONTHLY_CAPACITY,
    ]);
    return [label, number(budget), `yaklaşık ${number(leads)}`];
  });
  report.sections.push(
    `### ${monthName(NEXT_MONTH)} lead senaryosu\n\nVarsayım: lead maliyeti ${monthName(CURRENT_MONTH)} düzeyinde kalır (${number(costPerLead, 2)} TL).\n\n${table(["Senaryo", "Bütçe (TL)", "Lead"], rows)}`,
  );
}

const scenariosOf = (base: number, label: string): Scenario[] => [
  { label, budget: base },
  {
    label: `%${BUDGET_INCREASE_PCT} artış`,
    budget: (base * (100 + BUDGET_INCREASE_PCT)) / 100,
  },
];

async function readFinance(run: Run) {
  const sql = SQL.finance;
  const rows = await run("finance", "finance", sql, "Nakit, rezerv ve marj bilgisini okuyor");
  const facts = new Map(rows.map((row) => [row.metric, Number(row.value)]));
  return (metric: string) => {
    const value = facts.get(metric);
    if (value === undefined) throw new Error(`Missing finance fact: ${metric}`);
    return value;
  };
}

type Fact = Awaited<ReturnType<typeof readFinance>>;

function cashSection(fact: Fact, report: Report) {
  const cash = fact("available_cash_try");
  const collections = fact("forecast_collections_try");
  const outflows = fact("committed_outflows_next_month_try");
  const reserve = fact("minimum_cash_reserve_try");
  const current = fact("current_marketing_budget_try");
  const rows = scenariosOf(current, "Mevcut bütçe").map(({ label, budget }) => {
    const end = cash + collections - outflows - (budget - current);
    report.checks.push([
      `${monthName(NEXT_MONTH)} sonu nakit, ${label} (STR-02)`,
      `${number(end)} TL`,
      `en az ${number(reserve)} TL`,
      end >= reserve,
    ]);
    return [
      label,
      `${number(cash)} + ${number(collections)} − ${number(outflows)} − ${number(budget - current)}`,
      number(end),
    ];
  });
  report.sections.push(
    `### ${monthName(NEXT_MONTH)} sonu nakit\n\nMevcut nakit + tahsilat tahmini − taahhütlü çıkışlar − ek bütçe. Taahhütlü çıkışlar mevcut bütçeyi içerir (FIN-A1); tahsilat tahmini ek bütçenin getirisini içermez (FIN-A2).\n\n${table(["Senaryo", "İşlem", "Ay sonu nakit (TL)"], rows)}`,
  );
}

function contributionSection(
  fact: Fact,
  sales: Map<string, Row>,
  marketing: Map<string, Row>,
  report: Report,
) {
  const margin = fact("contribution_margin_pct");
  const line = (label: string, revenue: number, spend: number) => {
    const contribution = (revenue * margin) / 100 - spend;
    const share = (100 * contribution) / revenue;
    const operation = `${number(revenue)} × %${number(margin)} − ${number(spend)} = ${number(contribution)}`;
    return { share, row: [label, operation, percent(share, 2)] };
  };
  const check = (label: string, share: number) =>
    report.checks.push([
      `Pazarlama sonrası katkı, ${label} (STR-02)`,
      percent(share, 2),
      `en az %${MIN_CONTRIBUTION_PCT}`,
      share >= MIN_CONTRIBUTION_PCT,
    ]);

  const months = [...sales.keys()].map((month) => {
    const spend = Number(marketing.get(month)?.spend);
    const result = line(monthName(month), Number(sales.get(month)?.revenue), spend);
    if (month === CURRENT_MONTH) check(monthName(month), result.share);
    return result.row;
  });
  const revenue = Number(sales.get(CURRENT_MONTH)?.revenue);
  const budget = fact("current_marketing_budget_try");
  const next = scenariosOf(budget, "Mevcut bütçe").map((scenario) => {
    const label = `${monthName(NEXT_MONTH)}, ${scenario.label}`;
    const result = line(label, revenue, scenario.budget);
    check(label, result.share);
    return result.row;
  });
  report.sections.push(
    `### Pazarlama sonrası katkı\n\nNet gelir × katkı marjı − pazarlama harcaması (FIN-A3). ${monthName(NEXT_MONTH)} satırlarının varsayımı: net gelir ${monthName(CURRENT_MONTH)} düzeyinde kalır; bu bir gelir tahmini değildir.\n\n${table(["Dönem", "İşlem (TL)", "Net gelire oranı"], [...months, ...next])}`,
  );
}

const NOT_CHECKED = {
  general: [
    "Ek bütçenin satışa ve gelire etkisi",
    "Marjinal müşteri edinme maliyeti ve müşteri yaşam boyu değeri (veride yok)",
    "Organik satışlar (veride yok)",
    "Açık leadlerin kaçının satışa döneceği",
    "Fazla mesainin maliyeti ve yeni kadro seçeneği",
    "Yönetim notları, ürün kullanımı ve teknik olayların etkisi",
  ],
  causes: ["Rakamlardaki değişimlerin nedenleri"],
};

export async function writeRuleReport(
  questionId: ReadyQuestionId,
  role: Role,
  databases: Databases,
  writer: Writer,
): Promise<string> {
  const run = createRunner(databases, writer);
  const report: Report = { sections: [], checks: [] };
  const seesFinance = databasesFor(role, "single_agent").includes("finance");

  switch (questionId) {
    case "november-sales": {
      await salesSection(run, report);
      const sql = SQL.salesByChannel;
      const rows = await run("sales", "company", sql, "Kanallara göre satışları okuyor");
      report.sections.push(
        `### ${monthName(CURRENT_MONTH)}, kanallara göre\n\n${table(
          ["Kanal", "Lead", "Satış"],
          rows.map((row) => [
            CHANNELS[String(row.channel)] ?? String(row.channel),
            number(Number(row.leads)),
            number(Number(row.sales)),
          ]),
        )}`,
      );
      break;
    }
    case "leads-vs-sales": {
      await marketingSection(run, report);
      await salesSection(run, report);
      const sql = SQL.lostReasons;
      const rows = await run("sales", "company", sql, "Kayıp nedenlerini karşılaştırıyor");
      report.sections.push(
        `### Kayıp nedenleri\n\n${table(
          ["Neden", monthName(BASE_MONTH), monthName(CURRENT_MONTH)],
          rows.map((row) => [
            REASONS[String(row.reason)] ?? String(row.reason),
            number(Number(row.base)),
            number(Number(row.current)),
          ]),
        )}`,
      );
      await operationsSection(run, report);
      break;
    }
    case "december-capacity": {
      await operationsSection(run, report);
      const marketing = await marketingSection(run, report);
      const spend = Number(marketing.get(CURRENT_MONTH)?.spend);
      const label = `${monthName(CURRENT_MONTH)} harcaması`;
      leadScenarios(marketing, scenariosOf(spend, label), report);
      break;
    }
    case "cash-reserve": {
      cashSection(await readFinance(run), report);
      break;
    }
    case "budget-30": {
      const sales = await salesSection(run, report);
      const marketing = await marketingSection(run, report);
      await operationsSection(run, report);
      if (seesFinance) {
        const fact = await readFinance(run);
        const budget = fact("current_marketing_budget_try");
        leadScenarios(marketing, scenariosOf(budget, "Mevcut bütçe"), report);
        cashSection(fact, report);
        contributionSection(fact, sales, marketing, report);
      } else {
        // The budget is a finance figure, so the last actual spend is the base here.
        const spend = Number(marketing.get(CURRENT_MONTH)?.spend);
        const label = `${monthName(CURRENT_MONTH)} harcaması`;
        leadScenarios(marketing, scenariosOf(spend, label), report);
      }
      break;
    }
  }

  const checks = report.checks.length
    ? `### Eşik kontrolleri\n\n${table(
        ["Kontrol", "Değer", "Sınır", "Durum"],
        report.checks.map(([control, value, limit, met]) => [
          control,
          value,
          limit,
          met ? "Sağlanıyor" : "Sağlanmıyor",
        ]),
      )}`
    : "";
  const hidden =
    seesFinance || questionId !== "budget-30"
      ? []
      : ["Finans kontrolleri bu kullanıcıya görünmüyor; yapılmadı."];
  const missing = [
    ...hidden,
    ...(questionId === "leads-vs-sales" ? NOT_CHECKED.causes : []),
    ...NOT_CHECKED.general,
  ];

  return [
    "## Kural tabanlı rapor",
    "Bu rapor yapay zekâ kullanmadan, sabit sorgularla hazırlandı. Yalnızca rakamları ve eşik kontrollerini gösterir; yorum veya öneri içermez.",
    checks,
    ...report.sections,
    `### Kontrol edilmeyenler\n\n${missing.map((item) => `- ${item}`).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
