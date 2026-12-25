import type { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import type { Role } from "../../src/server/access.ts";
import type { ReadyQuestionId } from "../../src/server/answer/ready-questions.ts";
import { MONTHLY_CAPACITY, SLA_TARGET_PCT } from "../../src/server/answer/rule-format.ts";
import { DOCUMENTS } from "../../src/server/data/documents.ts";
import { chartSchema } from "../../src/shared/chart.ts";
import { asD1 } from "../helpers/d1.ts";
import { loadDatabases } from "../helpers/databases.ts";
import { textOf } from "../helpers/stream.ts";
import { attempts, loaded, ofType, run } from "../helpers/team.ts";

const NO_AI = "Bu cevapta yapay zekâ kullanılmadı.";

async function ask(
  questionId: ReadyQuestionId,
  role: Role = "top_management",
  databases?: Parameters<typeof run>[3],
) {
  const options = { simulation: { pauseMs: 0 }, recordings: {} };
  const chunks = await run(role, { questionId }, options, databases);
  expect(attempts(chunks)).toEqual(["rules"]);
  const text = textOf(chunks);
  const charts = ofType(chunks, "data-chart").map((chunk) => chartSchema.parse(chunk.data));
  const [lead = ""] = text.split("\n\n");
  return { text, charts, lead };
}

/** The test databases with one change. */
function changed(database: "company" | "finance", sql: string) {
  const copy = loadDatabases();
  copy[database].exec(sql);
  return { company: asD1(copy.company), finance: asD1(copy.finance) };
}

const numbers = (db: DatabaseSync, sql: string) =>
  Object.values(db.prepare(sql).get() as object).map(Number);
const company = (sql: string) => numbers(loaded.company, sql);
const fact = (metric: string) =>
  numbers(
    loaded.finance,
    `SELECT value FROM finance_facts WHERE metric = '${metric}'`,
  )[0] as number;
const tr = (value: number, digits = 0) =>
  value.toLocaleString("tr-TR", { maximumFractionDigits: digits });
const pct = (value: number, digits = 0) => `%${tr(value, digits)}`;
const salesIn = (month: string, where = "1") =>
  company(
    `SELECT SUM(leads), SUM(sales), SUM(open_leads_end) FROM sales_monthly
     WHERE month = '2026-${month}' AND ${where}`,
  ) as [number, number, number];
const operationsIn = (month: string) => {
  const [incoming = 0, within = 0] = company(
    `SELECT SUM(incoming_leads), SUM(leads_within_4h) FROM operations_daily
     WHERE date LIKE '2026-${month}%'`,
  );
  return { incoming, sla: (100 * within) / incoming };
};

function expectAll(text: string, parts: string[]) {
  for (const part of parts) expect(text).toContain(part);
}

function expectShape({ lead, text }: { lead: string; text: string }) {
  expect(lead.length).toBeLessThanOrEqual(200);
  expectAll(text, [NO_AI, "## Gerekçe", "## Rakamlar", "\n## Kontrol edilmeyenler"]);
  expect(text).not.toContain("## Kural tabanlı rapor");
}

function expectTodaysReport({ text, charts }: { text: string; charts: unknown[] }) {
  expect(text.startsWith("## Kural tabanlı rapor")).toBe(true);
  expect(text).not.toContain(NO_AI);
  expect(charts).toEqual([]);
}

describe("November sales", () => {
  test("every figure comes from the source tables", async () => {
    const [, sales, open] = salesIn("11");
    const [attributed = 0] = company(
      "SELECT SUM(attributed_sales) FROM marketing_monthly WHERE month = '2026-11'",
    );
    const channel = (name: string) => tr(salesIn("11", `channel = '${name}'`)[1]);
    const answer = await ask("november-sales");
    expectShape(answer);
    expect(answer.lead).toBe(
      `Kasım'da ücretli kanallarda ${tr(sales)} satış oldu. Ay sonunda açık kalan ${tr(open)} lead'den gelecek satışlar sonraki aylara yazılır.`,
    );
    expectAll(answer.text, [
      `Reklam platformu ${tr(attributed)} satış bildiriyor`,
      `**Kanallar:** Arama ${channel("arama")}, Sosyal ${channel("sosyal")}, İş ortaklığı ${channel("is_ortakligi")}.`,
      `**Önceki aylar:** Eylül ${tr(salesIn("09")[1])}, Ekim ${tr(salesIn("10")[1])}.`,
      "**Kapsam:** Organik satışlar bu veride yok.",
    ]);
    expect(answer.charts).toMatchObject([
      { type: "conflict", figures: [{ value: tr(attributed) }, { value: tr(sales) }] },
    ]);
  });

  test("with no open lead the answer does not mention later sales", async () => {
    const answer = await ask(
      "november-sales",
      "finance",
      changed("company", "UPDATE sales_monthly SET open_leads_end = 0"),
    );
    expect(answer.lead).not.toContain("açık");
  });

  test("a platform figure that is not higher is not compared", async () => {
    const answer = await ask(
      "november-sales",
      "finance",
      changed("company", "UPDATE marketing_monthly SET attributed_sales = 0"),
    );
    expectShape(answer);
    expect(answer.text).not.toContain("Hangi rakam?");
    expect(answer.charts).toEqual([]);
  });
});

describe("leads and sales", () => {
  const UNREACHED = "reason IN ('ulasilamadi', 'sadece_bilgi_aliyordu')";

  test("every figure comes from the source tables", async () => {
    const [leadsBefore, salesBefore] = salesIn("09");
    const [leads, sales, open] = salesIn("11");
    const lost = (month: string, where = "1") =>
      company(
        `SELECT SUM(lost_leads) FROM lost_reasons_monthly WHERE month = '2026-${month}' AND ${where}`,
      )[0] as number;
    const unreached = lost("11", UNREACHED) - lost("09", UNREACHED);
    const allLost = lost("11") - lost("09");
    const social = (month: string) => salesIn(month, "channel = 'sosyal'");
    const [form = 0] = company(
      "SELECT SUM(leads) FROM ads_daily WHERE campaign_name = 'Hizli Form' AND date LIKE '2026-11%'",
    );
    const [marketing = 0] = company(
      "SELECT SUM(leads) FROM marketing_monthly WHERE month = '2026-11'",
    );
    const [before, now] = [operationsIn("09"), operationsIn("11")];
    const load = (value: number) => pct((100 * value) / MONTHLY_CAPACITY);

    const answer = await ask("leads-vs-sales");
    expectShape(answer);
    expect(answer.lead).toContain("kesin nedeni kanıtlamıyor");
    expectAll(answer.text, [
      `lead ${tr(leadsBefore)} → ${tr(leads)} (+${pct((100 * (leads - leadsBefore)) / leadsBefore)}), satış ${tr(salesBefore)} → ${tr(sales)}.`,
      `isteyenler ${tr(unreached)} kişi arttı. Bu, kayıp artışının ${pct((100 * unreached) / allLost)} kadarı (${tr(unreached)} / ${tr(allLost)}).`,
      `Lead artışının ${pct((100 * (social("11")[0] - social("09")[0])) / (leads - leadsBefore))} kadarı sosyal medyadan geldi; aynı dönemde sosyal medya satışı ${tr(social("09")[1])} → ${tr(social("11")[1])}.`,
      `Kasım lead'lerinin ${pct((100 * form) / marketing)} kadarı, Eylül'de yayında olmayan Hızlı Form'dan geldi.`,
      `Ekip doluluğu ${load(before.incoming)} → ${load(now.incoming)}, 4 saat içinde yanıt ${pct(before.sla, 1)} → ${pct(now.sla, 1)}.`,
      `**Açık kalanlar:** ${tr(open)} lead'in sonucu belli değil`,
    ]);
    expect(answer.charts.map((chart) => chart.type)).toEqual(["chain"]);
  });

  test.each([
    [
      "leads that did not rise",
      "UPDATE sales_monthly SET leads = leads + 6000 WHERE month = '2026-09' AND channel = 'arama'",
    ],
    [
      "sales that rose",
      "UPDATE sales_monthly SET sales = sales + 10 WHERE month = '2026-11' AND channel = 'arama'",
    ],
    [
      "unreached leads under half of the lead growth",
      "UPDATE sales_monthly SET leads = leads + 4000 WHERE month = '2026-11' AND channel = 'arama'",
    ],
    [
      "unreached leads under half of the lost growth",
      `UPDATE lost_reasons_monthly SET lost_leads = lost_leads + 2000
       WHERE month = '2026-11' AND reason = 'fiyat'`,
    ],
    [
      "occupancy that did not rise",
      `UPDATE operations_daily SET incoming_leads = incoming_leads * 2,
       leads_within_4h = leads_within_4h * 2 WHERE date LIKE '2026-09%'`,
    ],
    [
      "a 4-hour rate that did not fall",
      "UPDATE operations_daily SET leads_within_4h = incoming_leads WHERE date LIKE '2026-11%'",
    ],
  ])("%s leaves today's report", async (_, sql) => {
    expectTodaysReport(await ask("leads-vs-sales", "finance", changed("company", sql)));
  });

  test("social leads that grew little and no open lead leave out their sentences", async () => {
    const answer = await ask(
      "leads-vs-sales",
      "finance",
      changed(
        "company",
        `UPDATE sales_monthly SET leads = leads - 3000 WHERE month = '2026-11' AND channel = 'sosyal';
         UPDATE sales_monthly SET leads = leads + 3000 WHERE month = '2026-11' AND channel = 'arama';
         UPDATE sales_monthly SET open_leads_end = 0`,
      ),
    );
    expect(answer.text).not.toContain("kadarı sosyal medyadan geldi");
    expect(answer.text).toContain("**Kaynak:** Kasım lead'lerinin");
    expect(answer.text).not.toContain("Açık kalanlar");
  });

  test("a form that already ran in September is not called new", async () => {
    const sql = `UPDATE ads_daily SET campaign_name = 'Hizli Form' WHERE source_id =
      (SELECT MIN(source_id) FROM ads_daily WHERE channel = 'sosyal' AND date LIKE '2026-09%')`;
    const answer = await ask("leads-vs-sales", "finance", changed("company", sql));
    expect(answer.text).toContain("kadarı sosyal medyadan geldi");
    expect(answer.text).not.toContain("yayında olmayan");
  });

  test("without form leads in November neither the text nor the chart names the form", async () => {
    const sql = "UPDATE ads_daily SET leads = 0 WHERE campaign_name = 'Hizli Form'";
    const answer = await ask("leads-vs-sales", "finance", changed("company", sql));
    expectShape(answer);
    expect(answer.text).not.toContain("Hızlı Form");
    expect(JSON.stringify(answer.charts)).not.toContain("Hızlı Form");
  });

  test("a part that grew more than the whole gets no share", async () => {
    const answer = await ask(
      "leads-vs-sales",
      "finance",
      changed(
        "company",
        `UPDATE lost_reasons_monthly SET lost_leads = lost_leads - 200
         WHERE month = '2026-11' AND reason = 'fiyat';
         UPDATE sales_monthly SET leads = leads - 500 WHERE month = '2026-11' AND channel = 'arama'`,
      ),
    );
    expectShape(answer);
    expect(answer.text).toContain("kişi arttı.\n");
    expect(answer.text).not.toContain("kayıp artışının");
    expect(answer.text).not.toContain("kadarı sosyal medyadan geldi");
  });
});

describe("December capacity", () => {
  const overtime = MONTHLY_CAPACITY * 1.05;

  test("every figure comes from the source tables", async () => {
    const [spend = 0, leads = 0] = company(
      "SELECT SUM(spend_try), SUM(leads) FROM marketing_monthly WHERE month = '2026-11'",
    );
    const raised = (spend * 1.3) / (spend / leads);
    const [met, missed] = [operationsIn("09"), operationsIn("10")];
    const answer = await ask("december-capacity", "department_employee");
    expectShape(answer);
    expect(answer.lead).toContain(
      `en fazla ${tr(MONTHLY_CAPACITY)} lead işleyebilir, fazla mesaiyle ${tr(overtime)}.`,
    );
    expectAll(answer.text, [
      "Ancak 4 saat içinde yanıt hedefi bu sınıra gelmeden bozuluyor.",
      `20 temsilci × 790 lead = ${tr(MONTHLY_CAPACITY)} (OPS-01)`,
      `× 1,05 = ${tr(overtime)}`,
      `Ayda ${tr(met.incoming)} lead'e kadar tuttu; ${tr(missed.incoming)} lead gelen ayda oran ${pct(missed.sla, 1)} oldu.`,
      `yaklaşık ${tr(leads)} lead gelir, kapasitenin ${pct((100 * leads) / MONTHLY_CAPACITY)} kadarı.`,
      `yaklaşık ${tr(raised)} lead gelir; bu, fazla mesaiyle de karşılanamaz.`,
      "en az 6 hafta sürer (OPS-03)",
    ]);
    const months = ["06", "07", "08", "09", "10", "11"];
    const [chart] = answer.charts;
    expect(chart?.type === "bar" && chart.bars.map((bar) => bar.value)).toEqual(
      months.map((month) => Math.round(operationsIn(month).sla * 10) / 10),
    );
    expect(chart?.type === "bar" && chart.bars[3]?.label).toBe(`Eylül (${tr(met.incoming)} lead)`);
  });

  test.each([
    ["every month met the target", "UPDATE operations_daily SET leads_within_4h = incoming_leads"],
    [
      "a quiet month missed it",
      "UPDATE operations_daily SET leads_within_4h = 0 WHERE date LIKE '2026-06%'",
    ],
    [
      "only a month over capacity missed it",
      `UPDATE operations_daily SET leads_within_4h = incoming_leads WHERE date LIKE '2026-10%';
       UPDATE operations_daily SET incoming_leads = incoming_leads * 2 WHERE date LIKE '2026-11%'`,
    ],
  ])("when %s no break in the response time is claimed", async (_, sql) => {
    const answer = await ask("december-capacity", "finance", changed("company", sql));
    expectShape(answer);
    expect(answer.text).not.toContain("Ancak 4 saat");
    expect(answer.text).not.toContain("**Yanıt hızı:**");
  });

  test.each([
    [12_500, "lead gelir; bu, ancak fazla mesaiyle karşılanabilir."],
    [12_000, "Harcama %30 artarsa yaklaşık 15.600 lead gelir.\n"],
  ])("with %i leads in November the last clause fits", async (leads, sentence) => {
    const sql = `UPDATE marketing_monthly SET leads = CASE channel WHEN 'sosyal' THEN ${leads}
      ELSE 0 END WHERE month = '2026-11'`;
    const answer = await ask("december-capacity", "finance", changed("company", sql));
    expect(answer.text).toContain(sentence);
  });
});

describe("cash reserve", () => {
  const cash = () => {
    const current =
      fact("available_cash_try") +
      fact("forecast_collections_try") -
      fact("committed_outflows_next_month_try");
    const extra = fact("current_marketing_budget_try") * 0.3;
    return { current, raised: current - extra, extra };
  };
  const millions = (value: number) => `${tr(value / 1e6, 2)} milyon TL`;
  const withReserve = (value: number) =>
    changed(
      "finance",
      `UPDATE finance_facts SET value = ${value} WHERE metric = 'minimum_cash_reserve_try'`,
    );

  test("every figure comes from the source tables", async () => {
    const { current, raised, extra } = cash();
    const reserve = fact("minimum_cash_reserve_try");
    const collections = fact("forecast_collections_try");
    const margin = current - reserve;
    const answer = await ask("cash-reserve");
    expectShape(answer);
    expect(answer.lead).toBe(
      `Hayır, mevcut bütçeyle Aralık sonunda ${millions(current)} kalır; sınır ${millions(reserve)}. Bütçe %30 artarsa ${millions(raised)}'ye iner ve sınırın altında kalır.`,
    );
    expectAll(answer.text, [
      `Sınırın üstünde ${tr(margin)} TL kalıyor. Tahsilat ${tr(collections)} TL'lik tahminden yaklaşık ${pct((100 * margin) / collections, 1)} daha düşük gelirse bu pay biter (${tr(margin)} / ${tr(collections)}).`,
      `${tr(current)} − ${tr(extra)} = ${tr(raised)} TL.`,
      "**Tahmin:** Tahsilat bir tahmindir",
    ]);
    expect(answer.charts).toMatchObject([
      { title: "Aralık sonu nakit, mevcut bütçe", value: current, limit: reserve, met: true },
      { title: "Aralık sonu nakit, %30 artış", value: raised, limit: reserve, met: false },
    ]);
  });

  test("a current budget under the reserve says yes and nothing about the increase", async () => {
    const answer = await ask("cash-reserve", "finance", withReserve(5_500_000));
    expectShape(answer);
    expect(answer.lead).toBe(
      `Evet, mevcut bütçeyle bile Aralık sonunda ${millions(cash().current)} kalır; sınır 5,5 milyon TL.`,
    );
    expect(answer.text).not.toContain("Pay dar");
  });

  test("an increase that keeps the reserve says so, and a wide margin is not called thin", async () => {
    const answer = await ask("cash-reserve", "finance", withReserve(4_000_000));
    expectShape(answer);
    expect(answer.lead).toContain(
      `Bütçe %30 artsa da ${millions(cash().raised)} ile sınırın üstünde kalır.`,
    );
    expect(answer.text).not.toContain("Pay dar");
  });
});

test("the constants of the answers stand in the source documents", () => {
  expect(DOCUMENTS.operations_report).toContain(
    "20 temsilci. Temsilci başına aylık en fazla 790 lead",
  );
  expect(DOCUMENTS.operations_report).toContain("en az 6 hafta");
  expect(20 * 790).toBe(MONTHLY_CAPACITY);
  expect(DOCUMENTS.operations_report).toContain(`%${SLA_TARGET_PCT}'ına`);
});
