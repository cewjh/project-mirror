// The "Kural tabanlı rapor": key figures and threshold checks from fixed SQL, without a model.
// It states facts and checks only; a short answer from rule-answers.ts can stand above them. The
// user-facing text is Turkish.
import type { UIMessageStreamWriter } from "ai";
import type { AskMessage } from "../../shared/ask.ts";
import { type DatabaseName, databasesFor, dataOf, type Expert, type Role } from "../access.ts";
import { NEXT_MONTH } from "../config.ts";
import { notesForReader, notesForSql } from "../data/freshness-notes.ts";
import { queryDb } from "../data/query-db.ts";
import type { ReadyQuestionId } from "./ready-questions.ts";
import {
  cashReserve,
  decemberCapacity,
  leadsVsSales,
  novemberSales,
  type ShortAnswer,
} from "./rule-answers.ts";
import {
  BASE_MONTH,
  BUDGET_INCREASE_PCT,
  CURRENT_MONTH,
  MIN_CONTRIBUTION_PCT,
  MONTHLY_CAPACITY,
  monthName,
  number,
  OVERTIME_PCT,
  percent,
  percentOf,
  type Row,
  SQL as SHARED_SQL,
  SLA_TARGET_PCT,
  table,
} from "./rule-format.ts";

/** `finance` is read only for roles with finance access. */
export type Databases = Record<DatabaseName, D1Database>;
type Writer = UIMessageStreamWriter<AskMessage>;

const SQL = {
  ...SHARED_SQL,
  salesByChannel: `SELECT channel, SUM(leads) AS leads, SUM(sales) AS sales FROM sales_monthly
  WHERE month = '${CURRENT_MONTH}' GROUP BY channel ORDER BY channel`,
  lostReasons: `SELECT reason,
  SUM(CASE WHEN month = '${BASE_MONTH}' THEN lost_leads ELSE 0 END) AS base,
  SUM(CASE WHEN month = '${CURRENT_MONTH}' THEN lost_leads ELSE 0 END) AS current
  FROM lost_reasons_monthly GROUP BY reason ORDER BY current DESC`,
};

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
    const notes = notesForReader(notesForSql(sql, dataOf(agent).tables, result.rows.flat()));
    const evidence = { id, agent, kind: "query" as const, sql, ...result, notes };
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
    )}\n\n${monthName(CURRENT_MONTH)} sonunda ${number(open)} lead hâlâ açık; bunlardan gelecek satışlar sonraki aylara yazılır.`,
  );
  return rows;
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
  return rows;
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
        percent(percentOf(row.incoming, row.capacity)),
        percent(percentOf(row.within_4h, row.incoming)),
      ]),
    )}\n\nAylık azami işleme kapasitesi ${number(MONTHLY_CAPACITY)} lead (OPS-01). Geçici fazla mesai en fazla %${OVERTIME_PCT} ekler; onaylı yeni kadro yok (OPS-03).`,
  );
  const current = rows.find((row) => row.month === CURRENT_MONTH);
  const sla = percentOf(current?.within_4h, current?.incoming);
  report.checks.push([
    `${monthName(CURRENT_MONTH)} SLA uyumu (OPS-02)`,
    percent(sla),
    `en az %${SLA_TARGET_PCT}`,
    sla >= SLA_TARGET_PCT,
  ]);
  return rows;
}

type Scenario = { label: string; budget: number };

const rowOf = (rows: Row[], month: string) => rows.find((row) => row.month === month);

/** Next month's leads if the cost per lead stays at the current month's level. */
function leadScenarios(marketing: Row[], scenarios: Scenario[], report: Report) {
  const current = rowOf(marketing, CURRENT_MONTH);
  const costPerLead = Number(current?.spend) / Number(current?.leads);
  const volumes = scenarios.map(({ budget }) => budget / costPerLead);
  const rows = scenarios.map(({ label, budget }, i) => {
    const leads = volumes[i] as number;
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
  return volumes as [number, number];
}

const scenariosOf = (base: number, label: string): [Scenario, Scenario] => [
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
  const scenarios = scenariosOf(current, "Mevcut bütçe");
  const ends = scenarios.map(({ budget }) => cash + collections - outflows - (budget - current));
  const rows = scenarios.map(({ label, budget }, i) => {
    const end = ends[i] as number;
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
  const [now, raised] = ends as [number, number];
  return { current: now, raised, reserve, collections, extra: scenarios[1].budget - current };
}

function contributionSection(fact: Fact, sales: Row[], marketing: Row[], report: Report) {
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

  const months = sales.map((row) => {
    const month = String(row.month);
    const spend = Number(rowOf(marketing, month)?.spend);
    const result = line(monthName(month), Number(row.revenue), spend);
    if (month === CURRENT_MONTH) check(monthName(month), result.share);
    return result.row;
  });
  const revenue = Number(rowOf(sales, CURRENT_MONTH)?.revenue);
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

const OPEN_LEADS = "Açık leadlerin kaçının satışa döneceği";
const EXTRA_BUDGET = "Ek bütçenin satışa ve gelire etkisi";
const OPERATIONAL = "Yönetim notları, ürün kullanımı ve teknik olayların etkisi";

const NOT_CHECKED: Record<ReadyQuestionId, string[]> = {
  "november-sales": ["Organik satışlar (veride yok)", OPEN_LEADS],
  "leads-vs-sales": ["Rakamlardaki değişimlerin kesin nedenleri", OPEN_LEADS, OPERATIONAL],
  "december-capacity": ["Fazla mesainin maliyeti ve yeni kadro seçeneği", EXTRA_BUDGET],
  "cash-reserve": [EXTRA_BUDGET, "Ay içindeki en düşük nakit (yalnızca ay sonu hesaplandı)"],
  "budget-30": [
    EXTRA_BUDGET,
    "Marjinal müşteri edinme maliyeti ve müşteri yaşam boyu değeri (veride yok)",
    "Organik satışlar (veride yok)",
    OPEN_LEADS,
    "Fazla mesainin maliyeti ve yeni kadro seçeneği",
    OPERATIONAL,
  ],
};

const bullets = (items: string[]) => items.map((item) => `- ${item}`).join("\n");

/** With `withAnswer`, the short answer stands above the report when the figures support one. */
export async function writeRuleReport(
  questionId: ReadyQuestionId,
  role: Role,
  databases: Databases,
  writer: Writer,
  withAnswer: boolean,
): Promise<string> {
  const run = createRunner(databases, writer);
  const report: Report = { sections: [], checks: [] };
  const seesFinance = databasesFor(role, "single_agent").includes("finance");
  let answer: ShortAnswer | null = null;

  switch (questionId) {
    case "november-sales": {
      const sales = await salesSection(run, report);
      const sql = SQL.salesByChannel;
      const rows = await run("sales", "company", sql, "Kanallara göre satışları okuyor");
      const nameOf = (row: Row) => CHANNELS[String(row.channel)] ?? String(row.channel);
      report.sections.push(
        `### ${monthName(CURRENT_MONTH)}, kanallara göre\n\n${table(
          ["Kanal", "Lead", "Satış"],
          rows.map((row) => [nameOf(row), number(Number(row.leads)), number(Number(row.sales))]),
        )}`,
      );
      if (withAnswer) {
        const purpose = "Reklam platformunun bildirdiği satışı okuyor";
        answer = novemberSales({
          sales,
          channels: rows.map((row) => ({ name: nameOf(row), sales: Number(row.sales) })),
          marketing: await run("marketing", "company", SQL.marketing, purpose),
        });
      }
      break;
    }
    case "leads-vs-sales": {
      const marketing = await marketingSection(run, report);
      const sales = await salesSection(run, report);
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
      const operations = await operationsSection(run, report);
      if (withAnswer) {
        const social = "Hızlı Form harcamasını ve lead'lerini ayırıyor";
        const socialSales = "Sosyal medya satışlarını Eylül ve Kasım için okuyor";
        answer = leadsVsSales({
          marketing,
          sales,
          lost: rows,
          operations,
          social: await run("marketing", "company", SQL.social, social),
          socialSales: await run("sales", "company", SQL.socialSales, socialSales),
        });
      }
      break;
    }
    case "december-capacity": {
      const operations = await operationsSection(run, report);
      const marketing = await marketingSection(run, report);
      const spend = Number(rowOf(marketing, CURRENT_MONTH)?.spend);
      const label = `${monthName(CURRENT_MONTH)} harcaması`;
      const [leads, raised] = leadScenarios(marketing, scenariosOf(spend, label), report);
      if (withAnswer) answer = decemberCapacity(operations, leads, raised);
      break;
    }
    case "cash-reserve": {
      const cash = cashSection(await readFinance(run), report);
      if (withAnswer) answer = cashReserve(cash);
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
        const spend = Number(rowOf(marketing, CURRENT_MONTH)?.spend);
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
  const missing = bullets([...hidden, ...NOT_CHECKED[questionId]]);

  if (!answer) {
    return [
      "## Kural tabanlı rapor",
      "Bu rapor yapay zekâ kullanmadan, sabit sorgularla hazırlandı. Yalnızca rakamları ve eşik kontrollerini gösterir; yorum veya öneri içermez.",
      checks,
      ...report.sections,
      `### Kontrol edilmeyenler\n\n${missing}`,
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  for (const [index, chart] of answer.charts.entries()) {
    writer.write({ type: "data-chart", id: `rule-chart-${index + 1}`, data: chart });
  }
  return [
    answer.lead,
    "Bu cevapta yapay zekâ kullanılmadı. Yorum kuralları önceden yazıldı, rakamlar şimdi şirket verisinden hesaplandı.",
    `## Gerekçe\n\n${bullets(answer.reasons)}`,
    "## Rakamlar",
    checks,
    ...report.sections,
    `## Kontrol edilmeyenler\n\n${missing}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}
