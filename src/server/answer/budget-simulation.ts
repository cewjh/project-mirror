// The "Kural tabanlı simülasyon" of the budget question: the agents and tools of a live run, led by
// a fixed script instead of a model. Every figure is calculated from the databases; the reasoning is
// written here as rules. The user-facing text is Turkish. Nothing here may reach a model or an eval.
import type { ToolSet, UIMessageStreamWriter } from "ai";
import type { AskMessage } from "../../shared/ask.ts";
import type { Chart } from "../../shared/chart.ts";
import { documentsFor, type Expert, expertsFor, type Reader, type Role } from "../access.ts";
import { createParts, tracked } from "../agents/run.ts";
import { createAskExpertTool } from "../tools/ask-expert.ts";
import { createReadDocumentTool } from "../tools/read-document.ts";
import { createRunQueryTool } from "../tools/run-query.ts";
import { createShowChartTool } from "../tools/show-chart.ts";
import {
  BASE_MONTH,
  BUDGET_INCREASE_PCT,
  CURRENT_MONTH,
  MIN_CONTRIBUTION_PCT,
  MONTHLY_CAPACITY,
  number,
  percent,
  SLA_TARGET_PCT,
  SQL,
} from "./rule-format.ts";
import type { Databases } from "./rule-report.ts";

const APRIL_BUDGET_PCT = 25; // MTG-01
const APRIL_SALES_PCT = 9; // MTG-01
const CEO_APPROVAL_PCT = 10; // STR-04
const PRIORITY_TOOL_DATE = "18 Ocak 2027"; // TEC-04

const FORM = "Hizli Form"; // campaign_name in ads_daily
const MONTHS = `('${BASE_MONTH}', '${CURRENT_MONTH}')`;

const QUERIES = {
  social: `SELECT substr(date, 1, 7) AS month,
  SUM(CASE WHEN campaign_name = '${FORM}' THEN spend_try ELSE 0 END) AS form_spend,
  SUM(CASE WHEN campaign_name = '${FORM}' THEN leads ELSE 0 END) AS form_leads,
  SUM(CASE WHEN campaign_name <> '${FORM}' THEN spend_try ELSE 0 END) AS other_spend,
  SUM(CASE WHEN campaign_name <> '${FORM}' THEN leads ELSE 0 END) AS other_leads
  FROM ads_daily WHERE channel = 'sosyal' GROUP BY month ORDER BY month`,
  socialSales: `SELECT month, SUM(leads) AS leads, SUM(sales) AS sales,
  SUM(net_revenue_try) AS revenue FROM sales_monthly
  WHERE channel = 'sosyal' AND month IN ${MONTHS} GROUP BY month ORDER BY month`,
  socialLost: `SELECT reason,
  SUM(CASE WHEN month = '${BASE_MONTH}' THEN lost_leads ELSE 0 END) AS base,
  SUM(CASE WHEN month = '${CURRENT_MONTH}' THEN lost_leads ELSE 0 END) AS current
  FROM lost_reasons_monthly WHERE channel = 'sosyal' AND month IN ${MONTHS}
  GROUP BY reason ORDER BY current DESC`,
  // Only up to 23 November: later customers have not had 7 days yet.
  activation: `SELECT substr(date, 1, 7) AS month, SUM(new_customers) AS new_customers,
  SUM(activated_7d) AS activated_7d FROM product_daily
  WHERE channel = 'sosyal' AND (date BETWEEN '2026-09-01' AND '2026-09-30'
  OR date BETWEEN '2026-11-01' AND '2026-11-23') GROUP BY month ORDER BY month`,
  system: `SELECT substr(date, 1, 7) AS month, ROUND(AVG(uptime_pct), 3) AS uptime_pct,
  MAX(avg_lead_sync_delay_min) AS max_sync_delay_min, SUM(lost_lead_records) AS lost_records
  FROM system_daily GROUP BY month ORDER BY month`,
};

type Row = Record<string, string | number>;
type Agent = Reader & ("orchestrator" | Expert);

type Findings = {
  marketing: {
    spend: number;
    leads: number;
    attributed: number;
    costBefore: number;
    formSpend: number;
    formLeads: number;
  };
  sales: {
    before: Row;
    now: Row;
    socialBefore: Row;
    socialNow: Row;
    /** Growth in lost social leads: the unreachable or information-only ones, and all of them. */
    lostGrowth: { unreachedOrInfoOnly: number; all: number };
  };
  operations: { leads: number; slaBefore: number; sla: number };
  product: { before: number; now: number };
  finance: (metric: string) => number;
};

const byMonth = (rows: Row[], month: string) => {
  const row = rows.find((each) => each.month === month);
  if (!row) throw new Error(`Missing month: ${month}`);
  return row;
};

/** A short wait, so a reader can follow the steps. After an abort it ends at once. */
export const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (ms <= 0 || signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });

const percentOf = (part: unknown, whole: unknown) => (100 * Number(part)) / Number(whole);

/** Runs the script of the live run: documents, then the experts in parallel. */
async function investigate(
  role: Role,
  databases: Databases,
  run: Parameters<typeof tracked>[0],
  wait: () => Promise<void>,
) {
  const call = async (tools: ToolSet, name: string, input: object) => {
    const execute = tools[name]?.execute;
    if (!execute) throw new Error(`No tool: ${name}`);
    // Not for the experts themselves, so that all of them start at once.
    if (name !== "ask_expert") await wait();
    const output = await execute(input as never, { toolCallId: name, messages: [] } as never);
    const { error } = output as { error?: string };
    if (error) throw new Error(error);
    return output as { columns: string[]; rows: (string | number)[][] };
  };

  const toolsOf = (agent: Agent) => {
    const tools: ToolSet = {};
    const query = createRunQueryTool(role, agent, databases);
    const document = createReadDocumentTool(role, agent);
    if (query) tools.run_query = query;
    if (document) tools.read_document = document;
    return tracked(run, agent, tools);
  };

  const query = async (agent: Expert, sql: string, purpose: string): Promise<Row[]> => {
    const { columns, rows } = await call(toolsOf(agent), "run_query", { sql, purpose });
    return rows.map(
      (row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])) as Row,
    );
  };

  const read = (agent: Agent, name: string, purpose: string) =>
    call(toolsOf(agent), "read_document", { name, purpose });

  const found: Partial<Findings> = {};
  const said: Partial<Record<Expert, string>> = {};

  const experts: Record<Expert, () => Promise<string>> = {
    marketing: async () => {
      const months = await query(
        "marketing",
        SQL.marketing,
        "Aylık harcama, lead ve atıflı satışı okuyor",
      );
      const social = await query(
        "marketing",
        QUERIES.social,
        "Hızlı Form harcamasını ve lead'lerini ayırıyor",
      );
      const now = byMonth(months, CURRENT_MONTH);
      const before = byMonth(months, BASE_MONTH);
      const form = byMonth(social, CURRENT_MONTH);
      found.marketing = {
        spend: Number(now.spend),
        leads: Number(now.leads),
        attributed: Number(now.attributed_sales),
        costBefore: Number(before.spend) / Number(before.leads),
        formSpend: Number(form.form_spend),
        formLeads: Number(form.form_leads),
      };
      return `Kasım lead'lerinin ${percent(percentOf(form.form_leads, now.leads), 0)}'i Hızlı Form'dan geldi.`;
    },
    sales: async () => {
      const months = await query("sales", SQL.sales, "Satış sonuçlarını aylara göre okuyor");
      const social = await query(
        "sales",
        QUERIES.socialSales,
        "Sosyal medya satışlarını Eylül ve Kasım için okuyor",
      );
      const lost = await query(
        "sales",
        QUERIES.socialLost,
        "Sosyal medyada kayıp nedenlerini karşılaştırıyor",
      );
      const before = byMonth(months, BASE_MONTH);
      const now = byMonth(months, CURRENT_MONTH);
      const growth = (rows: Row[]) =>
        rows.reduce((sum, row) => sum + Number(row.current) - Number(row.base), 0);
      found.sales = {
        before,
        now,
        socialBefore: byMonth(social, BASE_MONTH),
        socialNow: byMonth(social, CURRENT_MONTH),
        lostGrowth: {
          unreachedOrInfoOnly: growth(
            lost.filter((row) =>
              ["ulasilamadi", "sadece_bilgi_aliyordu"].includes(String(row.reason)),
            ),
          ),
          all: growth(lost),
        },
      };
      return `Eylül'den Kasım'a lead ${number(Number(before.leads))}'ten ${number(Number(now.leads))}'e çıktı, satış ${number(Number(before.sales))}'den ${number(Number(now.sales))}'e indi.`;
    },
    operations: async () => {
      const months = await query(
        "operations",
        SQL.operations,
        "Doluluk ve yanıt süresini hesaplıyor",
      );
      await read("operations", "operations_report", "Operasyon raporunu okuyor");
      const now = byMonth(months, CURRENT_MONTH);
      const before = byMonth(months, BASE_MONTH);
      const sla = percentOf(now.within_4h, now.incoming);
      const slaBefore = percentOf(before.within_4h, before.incoming);
      found.operations = { leads: Number(now.incoming), slaBefore, sla };
      return `4 saat içinde yanıt ${percent(slaBefore)}'den ${percent(sla)}'ya düştü, hedef %${SLA_TARGET_PCT} (OPS-02).`;
    },
    product: async () => {
      const months = await query(
        "product",
        QUERIES.activation,
        "Yeni müşterilerin ilk 7 gün ders tamamlamasını okuyor",
      );
      const rate = (month: string) => {
        const row = byMonth(months, month);
        return percentOf(row.activated_7d, row.new_customers);
      };
      found.product = { before: rate(BASE_MONTH), now: rate(CURRENT_MONTH) };
      return `Sosyal medyadan gelen müşterilerin ilk 7 günde ders tamamlama oranı ${percent(found.product.before, 0)}'dan ${percent(found.product.now, 0)}'ye indi (1-23 Kasım). Nedeni bilinmiyor.`;
    },
    technology: async () => {
      await query("technology", QUERIES.system, "Sistem sağlığını ve aktarım gecikmesini okuyor");
      await read("technology", "technology_report", "Teknoloji raporunu okuyor");
      return `Aralık için altyapı kısıtı öngörülmüyor (TEC-03). Lead önceliklendirme aracı ${PRIORITY_TOOL_DATE}'ye planlandı (TEC-04).`;
    },
    finance: async () => {
      const rows = await query("finance", SQL.finance, "Nakit, rezerv ve marj bilgisini okuyor");
      await read("finance", "finance_assumptions", "Finans varsayımlarını okuyor");
      const facts = new Map(rows.map((row) => [row.metric, Number(row.value)]));
      found.finance = (metric) => {
        const value = facts.get(metric);
        if (value === undefined) throw new Error(`Missing finance fact: ${metric}`);
        return value;
      };
      return "Nakit, asgari rezerv, tahsilat tahmini ve katkı marjı okundu.";
    },
  };

  const allowed = expertsFor(role);
  const orchestrator = tracked(run, "orchestrator", {
    ask_expert: createAskExpertTool(allowed, async (expert) => {
      const sentence = await experts[expert]();
      said[expert] = sentence;
      return sentence;
    }),
  });

  await read("orchestrator", "strategy", "Öncelikleri ve sınırları okuyor");
  const seesNotes = documentsFor(role, "orchestrator").includes("meeting_notes");
  if (seesNotes) await read("orchestrator", "meeting_notes", "Yönetim toplantı notlarını okuyor");

  const purposes: Record<Expert, string> = {
    marketing: "Pazarlama uzmanına reklam sonuçlarını soruyor",
    sales: "Satış uzmanına satış sonuçlarını soruyor",
    operations: "Operasyon uzmanına kapasiteyi soruyor",
    product: "Ürün uzmanına yeni müşterilerin kullanımını soruyor",
    technology: "Teknoloji uzmanına altyapı durumunu soruyor",
    finance: "Finans uzmanına nakit ve sınırları soruyor",
  };
  await Promise.all(
    allowed.map((expert) =>
      call(orchestrator, "ask_expert", {
        expert,
        question: "What do your figures say about the December marketing budget?",
        purpose: purposes[expert],
      }),
    ),
  );

  const { marketing, sales, operations, product, finance } = found;
  if (!marketing || !sales || !operations || !product) throw new Error("An expert is missing");
  return { marketing, sales, operations, product, finance, said, seesNotes };
}

type Investigation = Awaited<ReturnType<typeof investigate>>;

/** The three options. November is the base month; nothing is rounded here. */
function compare({ marketing, sales, finance }: Investigation) {
  const { spend, leads, formSpend, formLeads } = marketing;
  const { now, socialBefore, socialNow } = sales;
  const costPerLead = spend / leads;
  // The budget is a finance figure, so without it the last actual spend is the base.
  const budget = finance ? finance("current_marketing_budget_try") : spend;
  const budgets = {
    fixed: budget,
    raised: (budget * (100 + BUDGET_INCREASE_PCT)) / 100,
    halved: budget - formSpend / 2,
  };
  const volume = {
    fixed: budgets.fixed / costPerLead,
    raised: budgets.raised / costPerLead,
    halved: leads - formLeads / 2,
  };
  // What the other social campaigns would have sold at September's rate is not the form's.
  const formSales =
    Number(socialNow.sales) -
    ((Number(socialNow.leads) - formLeads) * Number(socialBefore.sales)) /
      Number(socialBefore.leads);
  const cut = percentOf(formSpend / 2, budget);
  const base = { costPerLead, budget, budgets, volume, formSales, cut };
  if (!finance) return { ...base, money: undefined };

  const margin = finance("contribution_margin_pct") / 100;
  const revenue = Number(now.revenue);
  const revenuePerSale = Number(socialNow.revenue) / Number(socialNow.sales);
  const breakEven = formSpend / (revenuePerSale * margin);
  const cash = finance("available_cash_try");
  const collections = finance("forecast_collections_try");
  const outflows = finance("committed_outflows_next_month_try");
  const outcome = (spent: number, lostSales: number) => {
    const lost = lostSales * revenuePerSale;
    return {
      lostSales,
      share: (100 * ((revenue - lost) * margin - spent)) / (revenue - lost),
      cash: cash + collections - outflows - (spent - budget) - lost,
    };
  };
  return {
    ...base,
    money: {
      margin,
      revenue,
      revenuePerSale,
      breakEven,
      cash,
      collections,
      outflows,
      reserve: finance("minimum_cash_reserve_try"),
      current: (100 * (revenue * margin - spend)) / revenue,
      fixed: outcome(budgets.fixed, 0),
      raised: outcome(budgets.raised, 0),
      // The form's sales: the estimate, or as many as it would need to pay for itself.
      halved: [outcome(budgets.halved, formSales / 2), outcome(budgets.halved, breakEven / 2)],
      extraSales:
        (budgets.raised / (margin - MIN_CONTRIBUTION_PCT / 100) - revenue) /
        (revenue / Number(now.sales)),
    },
  };
}

type Comparison = ReturnType<typeof compare>;
type Outcome = { share: number; cash: number };

const shareMet = ({ share }: Outcome) => share >= MIN_CONTRIBUTION_PCT;

/**
 * No recommendation without these: every direction the text states holds, the increase breaks a
 * limit, and the halved form does not.
 */
function supported(
  { marketing, sales, operations, product }: Investigation,
  { costPerLead, volume, formSales, money }: Comparison,
) {
  const asStated =
    Number(sales.now.leads) > Number(sales.before.leads) &&
    Number(sales.now.sales) < Number(sales.before.sales) &&
    operations.sla < operations.slaBefore &&
    product.now < product.before &&
    costPerLead < marketing.costBefore &&
    sales.lostGrowth.unreachedOrInfoOnly > 0 &&
    sales.lostGrowth.all > 0 &&
    formSales > 0 &&
    (!money || formSales < money.breakEven);
  if (!asStated) return false;
  if (volume.raised <= MONTHLY_CAPACITY || volume.halved > MONTHLY_CAPACITY) return false;
  if (!money) return true;
  const within = (outcome: Outcome) => shareMet(outcome) && outcome.cash >= money.reserve;
  return !within(money.raised) && money.halved.every(within);
}

const fixed = (value: number, digits: number) =>
  new Intl.NumberFormat("tr-TR", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
const tens = (value: number) => number(Math.round(value / 10) * 10);
const occupancy = (leads: number) => percentOf(leads, MONTHLY_CAPACITY);
const met = (yes: boolean) => (yes ? "sağlanıyor" : "sağlanmıyor");
const ascending = (values: number[]) => values.toSorted((a, b) => a - b) as [number, number];
// Without finance access the budget is unknown, so the first option is November's spend.
const firstOption = (money: Comparison["money"]) => (money ? "Sabit bütçe" : "Kasım harcaması");

function options({ volume, money }: Comparison): Chart {
  const title = "Aralık için üç seçenek";
  const load = (leads: number) =>
    `${percent(occupancy(leads), 0)}${leads > MONTHLY_CAPACITY ? ", kapasite aşılıyor" : ""}`;
  const names = [firstOption(money), `%${BUDGET_INCREASE_PCT} artış`, "Hızlı Form yarıya (tahmin)"];
  const loads = [volume.fixed, volume.raised, volume.halved].map(load);
  if (!money) {
    const rows = names.map((name, i) => [name, loads[i] as string]);
    return { type: "table", title, columns: ["Seçenek", "Ekip doluluğu"], rows };
  }

  const single = (outcome: typeof money.fixed) => [
    `${percent(outcome.share, 2)}, ${met(shareMet(outcome))}`,
    `${fixed(outcome.cash / 1e6, 2)} milyon TL, ${met(outcome.cash >= money.reserve)}`,
  ];
  const [lowShare, highShare] = ascending(money.halved.map((outcome) => outcome.share));
  const [lowCash, highCash] = ascending(money.halved.map((outcome) => outcome.cash));
  const figures = [
    single(money.fixed),
    single(money.raised),
    [
      `%${fixed(lowShare, 1)}-${fixed(highShare, 1)}, ${met(money.halved.every(shareMet))}`,
      `${fixed(lowCash / 1e6, 2)}-${fixed(highCash / 1e6, 2)} milyon TL, ${met(lowCash >= money.reserve)}`,
    ],
  ];
  return {
    type: "table",
    title,
    columns: [
      "Seçenek",
      `Reklam sonrası kalan pay (en az %${MIN_CONTRIBUTION_PCT})`,
      `Ay sonu nakit (en az ${number(money.reserve / 1e6, 2)} milyon TL)`,
      "Ekip doluluğu",
    ],
    rows: names.map((name, i) => [name, ...(figures[i] as string[]), loads[i] as string]),
  };
}

function charts(investigation: Investigation, comparison: Comparison): [Chart, string][] {
  const { marketing, sales, operations } = investigation;
  return [
    [options(comparison), "Üç seçeneği karşılaştırıyor"],
    [
      {
        type: "conflict",
        title: "Kasım satışı için iki rakam var",
        figures: [
          { source: "Reklam platformu", value: number(marketing.attributed), counts: false },
          { source: "Şirket satış kaydı", value: number(Number(sales.now.sales)), counts: true },
        ],
        reason:
          "Reklam platformu aynı satışı birden fazla kanalda sayabilir (veri sözlüğü). 1 Ekim'de sayma kuralını da genişletti (TEC-02).",
      },
      "Kasım satışındaki iki rakamı gösteriyor",
    ],
    [
      {
        type: "chain",
        title: "Satış neden artmamış olabilir?",
        steps: [
          {
            text: `Lead Eylül'de ${number(Number(sales.before.leads))}, Kasım'da ${number(Number(sales.now.leads))} oldu.`,
            status: "known",
          },
          {
            text: `Kasım lead'lerinin ${percent(percentOf(marketing.formLeads, marketing.leads), 0)}'i Hızlı Form'dan geldi.`,
            status: "known",
          },
          {
            text: `Ekip doluluğu ${percent(occupancy(operations.leads), 0)}; 4 saat içinde yanıt ${percent(operations.slaBefore)}'den ${percent(operations.sla)}'ya düştü.`,
            status: "known",
          },
          { text: "İyi lead'ler geç aranıp kaybediliyor olabilir.", status: "suspected" },
        ],
      },
      "Satışın neden artmamış olabileceğini gösteriyor",
    ],
  ];
}

const bullets = (items: (string | false | undefined)[]) =>
  items
    .filter(Boolean)
    .map((item) => `- ${item}`)
    .join("\n");

/** The operations behind the figures, in the order of the table. */
function operationsText({ marketing, sales }: Investigation, comparison: Comparison) {
  const { spend, leads, formSpend, formLeads, costBefore } = marketing;
  const { socialBefore, socialNow, lostGrowth, now } = sales;
  const { costPerLead, budget, budgets, volume, formSales, cut, money } = comparison;
  const load = (value: number) => `kapasiteye oranı ${percent(occupancy(value))}`;
  const basics = [
    `Lead maliyeti: ${number(spend)} / ${number(leads)} = ${number(costPerLead, 2)} TL (Eylül'de ${number(costBefore, 2)} TL)`,
    `Kasım doluluğu: ${number(leads)} / ${number(MONTHLY_CAPACITY)} (OPS-01) = ${percent(occupancy(leads))}`,
    `${firstOption(money)}: ${number(budgets.fixed)} / ${number(costPerLead, 2)} = ${number(volume.fixed)} lead, ${load(volume.fixed)}`,
    `%${BUDGET_INCREASE_PCT} artış: ${number(budgets.raised)} / ${number(costPerLead, 2)} = ${number(volume.raised)} lead, ${load(volume.raised)}`,
    `Form yarıya: ${number(leads)} − ${number(formLeads)} / 2 = ${number(volume.halved)} lead, ${load(volume.halved)}`,
    `Formun tahmini satışı: ${number(Number(socialNow.sales))} − (${number(Number(socialNow.leads))} − ${number(formLeads)}) × ${number(Number(socialBefore.sales))} / ${number(Number(socialBefore.leads))} = ${number(formSales, 1)}`,
    `Yarıya inen bütçe: ${number(budget)} − ${number(formSpend)} / 2 = ${number(budgets.halved, 1)} TL (değişiklik -${percent(cut)})`,
    `Ulaşılamayan ve yalnızca bilgi isteyenlerin kayıp artışındaki payı: ${number(lostGrowth.unreachedOrInfoOnly)} / ${number(lostGrowth.all)} = ${percent(percentOf(lostGrowth.unreachedOrInfoOnly, lostGrowth.all), 0)}`,
  ];
  if (!money) return bullets(basics);

  const { revenue, revenuePerSale, margin, halved } = money;
  const marginText = percent(100 * margin);
  const [estimate, even] = halved as [(typeof halved)[number], (typeof halved)[number]];
  const cashBase = `${number(money.cash)} + ${number(money.collections)} − ${number(money.outflows)}`;
  return bullets([
    ...basics,
    `Formun başa baş satışı: ${number(formSpend)} / (${number(Number(socialNow.revenue))} / ${number(Number(socialNow.sales))} × ${marginText}) = ${number(money.breakEven, 1)}`,
    `Kasım'da reklam sonrası kalan pay: (${number(revenue)} × ${marginText} − ${number(spend)}) / ${number(revenue)} = ${percent(money.current, 2)}`,
    `Sabit bütçede pay: (${number(revenue)} × ${marginText} − ${number(budgets.fixed)}) / ${number(revenue)} = ${percent(money.fixed.share, 2)}`,
    `%${BUDGET_INCREASE_PCT} artışta pay: (${number(revenue)} × ${marginText} − ${number(budgets.raised)}) / ${number(revenue)} = ${percent(money.raised.share, 2)}`,
    `Sabit bütçede ay sonu nakit: ${cashBase} = ${number(money.fixed.cash)} TL`,
    `%${BUDGET_INCREASE_PCT} artışta ay sonu nakit: ${cashBase} − ${number(budgets.raised - budget)} = ${number(money.raised.cash)} TL`,
    `Satış başına gelir: ${number(Number(socialNow.revenue))} / ${number(Number(socialNow.sales))} = ${number(revenuePerSale, 2)} TL`,
    ...[
      { name: "tahmini satışla", sales: formSales, outcome: estimate },
      { name: "başa baş satışla", sales: money.breakEven, outcome: even },
    ].flatMap(({ name, sales, outcome }) => {
      const lost = number(outcome.lostSales * revenuePerSale);
      const left = `(${number(revenue)} − ${lost})`;
      const label = `Form yarıya, ${name}`;
      return [
        `${label}, kaybedilen gelir: ${number(outcome.lostSales, 1)} satış (${number(sales, 1)} / 2) × ${number(revenuePerSale, 2)} TL ≈ ${lost} TL`,
        `${label}, pay: (${left} × ${marginText} − ${number(budgets.halved, 1)}) / ${left} = %${fixed(outcome.share, 2)}`,
        `${label}, ay sonu nakit: ${cashBase} + ${number(budget - budgets.halved, 1)} − ${lost} = ${number(outcome.cash)} TL`,
      ];
    }),
    !shareMet(money.raised) &&
      `%${BUDGET_INCREASE_PCT} artış için gereken ek satış: (${number(budgets.raised)} / %${number(100 * margin - MIN_CONTRIBUTION_PCT)} − ${number(revenue)}) / (${number(revenue)} / ${number(Number(now.sales))}) = ${number(money.extraSales, 1)}`,
  ]);
}

function answerText(investigation: Investigation, comparison: Comparison) {
  const { marketing, sales, said, seesNotes } = investigation;
  const { budget, formSales, cut, money } = comparison;
  const cheaper = percent(100 * (1 - comparison.costPerLead / marketing.costBefore), 0);
  const halfForm = number(marketing.formSpend / 2000);
  const openLeads = number(Number(sales.now.open_leads));

  const reasons = bullets([
    `**Satış:** ${said.sales}`,
    `**Pazarlama:** ${said.marketing} Form tahminen ${number(formSales)} satış getirdi${money ? `; masrafını çıkarması için yaklaşık ${number(money.breakEven)} gerekiyordu` : ""}.`,
    `**Operasyon:** ${said.operations}`,
    money &&
      `**Finans:** ${
        shareMet(money.fixed)
          ? ""
          : `Gelir Kasım'daki gibi kalırsa sabit bütçe de %${MIN_CONTRIBUTION_PCT} hedefinin altında kalıyor. `
      }${
        shareMet(money.raised)
          ? `%${BUDGET_INCREASE_PCT} artış, ay sonu nakdi asgari rezervin altına indiriyor.`
          : `%${BUDGET_INCREASE_PCT} artışın hedefi tutturması için ayda yaklaşık ${tens(money.extraSales)} ek satış gerekiyor.`
      }`,
    `**Ürün:** ${said.product}`,
    `**Teknoloji:** ${said.technology}`,
  ]);

  const actions = [
    `Hızlı Form harcamasını ${number(marketing.formSpend / 1000)} bin TL'den yaklaşık ${halfForm} bin TL'ye indirin.`,
    `Forma "Beni arayın" ve "Önce bilgi gönderin" seçeneklerini ekleyin; ilk grubu öncelikli arayın. Eylül'den Kasım'a sosyal kanaldaki kayıp artışının ${percent(percentOf(sales.lostGrowth.unreachedOrInfoOnly, sales.lostGrowth.all), 0)}'i ulaşılamayan ve yalnızca bilgi isteyen kişilerden geliyor.`,
    "Boşalan parayı Aralık'ta harcamayın.",
    money
      ? "Ay sonunda reklam sonrası kalan parayı ve yanıt süresini Kasım'la karşılaştırın. Kalan para azalırsa eski dağılıma dönün."
      : `Ay sonunda satış sayısını ve yanıt süresini Kasım'la karşılaştırın. Satış, beklenen yaklaşık ${tens(formSales / 2)} satışlık düşüşten daha fazla azalırsa eski dağılıma dönün.`,
  ];

  const counter = bullets([
    `Lead maliyeti Eylül'den Kasım'a ${cheaper} düştü.${
      seesNotes
        ? ` Pazarlama bu yüzden artışı öneriyor (MTG-04). Nisan'da %${APRIL_BUDGET_PCT} daha yüksek bütçeyle satış %${APRIL_SALES_PCT} arttı; mevsim etkisi ayrıştırılmadı (MTG-01).`
        : ""
    }`,
    `Formu yarıya indirmek yaklaşık ${
      money ? `${tens(formSales / 2)}-${tens(money.breakEven / 2)}` : tens(formSales / 2)
    } satış kaybettirebilir.`,
  ]);

  const unknowns = bullets([
    "Formun gerçek satışı: şirket satış kaydı kampanya bazında tutulmuyor.",
    `${openLeads} açık lead'in sonucu.`,
    money && "Ek satışların parasının ne zaman geleceği.",
  ]);

  const assumptions = bullets([
    money
      ? "Aralık geliri ve lead maliyeti Kasım düzeyinde kalır; bu bir gelir tahmini değildir."
      : "Aralık'ta lead maliyeti Kasım düzeyinde kalır.",
    "Diğer sosyal medya kampanyaları Eylül'deki oranla satışa döner.",
    "Boşalan para harcanmaz.",
    !money && "Bütçe tutarı bu kullanıcıya görünmediği için Kasım harcaması esas alındı.",
    money && "Kaybedilen satışların tamamı peşin ödenecekti sayılır; nakit için temkinli durum.",
    money &&
      `%${BUDGET_INCREASE_PCT} artışın nakit rakamı ek tahsilat gelmeyeceğini varsayar (FIN-A2).`,
  ]);

  const decision = [
    `%${BUDGET_INCREASE_PCT} artış, %${CEO_APPROVAL_PCT}'u aştığı için CEO onayı ister (STR-04).`,
    cut <= CEO_APPROVAL_PCT &&
      `Önerilen değişiklik yaklaşık ${percent(cut)} ile bu sınırın altında kalıyor ve geri alınabilir.`,
    money &&
      `Formun Aralık planı ${number((2 * budget * CEO_APPROVAL_PCT) / 100 / 1000)} bin TL'yi aşarsa yarıya indirmek de sınırı geçer.`,
    "Nihai kararı yönetim verir.",
  ];

  return [
    `${money ? "Hayır" : "Görebildiğiniz verilere göre hayır"}, bütçeyi %${BUDGET_INCREASE_PCT} artırmayın. Hızlı Form harcamasını yarıya indirip bir ay ölçün.`,
    `Bu cevapta yapay zekâ kullanılmadı. Adımlar ve yorum kuralları önceden yazıldı, rakamlar şimdi şirket verisinden hesaplandı. ${
      money
        ? "Tablo, Aralık gelirinin Kasım'daki gibi kalacağını varsayar; form seçeneğinde kaybedilebilecek satışlar düşülmüştür."
        : "Tablo, lead maliyetinin Kasım'daki gibi kalacağını varsayar."
    }`,
    `## Gerekçe\n${reasons}`,
    `## Ne yapılmalı?\n${actions.map((action, i) => `${i + 1}. ${action}`).join("\n")}`,
    `## Karşı görüş\n${counter}`,
    `## Bilinmeyenler\n${unknowns}`,
    `## Kararı kim verir?\n${decision.filter(Boolean).join(" ")}`,
    `## Hesap ve varsayımlar\n${operationsText(investigation, comparison)}\n\nVarsayımlar:\n\n${assumptions}${money ? "" : "\n\nFinans kontrolleri bu kullanıcıya görünmüyor; yapılmadı."}`,
  ].join("\n\n");
}

/**
 * Writes the steps, evidence, and charts of the simulation and returns its answer. Null when the
 * figures no longer support the recommendation.
 */
export async function simulateBudgetAnswer(
  role: Role,
  databases: Databases,
  writer: UIMessageStreamWriter<AskMessage>,
  pauseMs: number,
  signal?: AbortSignal,
): Promise<string | null> {
  // Its own ids, so they cannot collide with those of a failed live attempt.
  const parts = createParts((part) => writer.write(part), "simulation-");
  const run = { parts };
  try {
    const wait = () => pause(pauseMs, signal);
    const investigation = await investigate(role, databases, run, wait);
    const comparison = compare(investigation);
    if (!supported(investigation, comparison)) return null;
    const show = tracked(run, "orchestrator", {
      show_chart: createShowChartTool((block) => parts.chart(block)),
    }).show_chart;
    for (const [block, purpose] of charts(investigation, comparison)) {
      await wait();
      await show?.execute?.({ purpose, block } as never, {} as never);
    }
    return answerText(investigation, comparison);
  } finally {
    // After a failed expert, the others must not write any more.
    parts.close();
  }
}
