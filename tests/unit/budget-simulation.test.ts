import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import type { Role } from "../../src/server/access.ts";
import { pause } from "../../src/server/answer/budget-simulation.ts";
import {
  MIN_CONTRIBUTION_PCT,
  MONTHLY_CAPACITY,
  SLA_TARGET_PCT,
} from "../../src/server/answer/rule-format.ts";
import { DOCUMENTS } from "../../src/server/data/documents.ts";
import { chartSchema } from "../../src/shared/chart.ts";
import { root } from "../data/load.ts";
import { asD1 } from "../helpers/d1.ts";
import { loadDatabases } from "../helpers/databases.ts";
import { textOf } from "../helpers/stream.ts";
import { attempts, loaded, ofType, run, shown } from "../helpers/team.ts";

const simulate = (role: Role, databases?: Parameters<typeof run>[3]) =>
  run(role, { questionId: "budget-30" }, { simulation: { pauseMs: 0 }, recordings: {} }, databases);
const chartsOf = (chunks: Awaited<ReturnType<typeof simulate>>) =>
  ofType(chunks, "data-chart").map((chunk) => chartSchema.parse(chunk.data));

/** The figures of the plan, calculated here again from the source tables. */
function expectedFigures() {
  const one = (db: typeof loaded.company, sql: string) =>
    Object.values(db.prepare(sql).get() as object).map(Number);
  const [spend = 0, leads = 0] = one(
    loaded.company,
    "SELECT SUM(spend_try), SUM(leads) FROM marketing_monthly WHERE month = '2026-11'",
  );
  const [formSpend = 0, formLeads = 0] = one(
    loaded.company,
    `SELECT SUM(spend_try), SUM(leads) FROM ads_daily
     WHERE campaign_name = 'Hizli Form' AND date LIKE '2026-11%'`,
  );
  const sales = (where: string) =>
    one(
      loaded.company,
      `SELECT SUM(leads), SUM(sales), SUM(net_revenue_try) FROM sales_monthly WHERE ${where}`,
    ) as [number, number, number];
  const [, allSales, revenue] = sales("month = '2026-11'");
  const [socialLeads, socialSales, socialRevenue] = sales("month = '2026-11' AND channel='sosyal'");
  const [beforeLeads, beforeSales] = sales("month = '2026-09' AND channel='sosyal'");
  const fact = (metric: string) =>
    one(loaded.finance, `SELECT value FROM finance_facts WHERE metric = '${metric}'`)[0] as number;
  const budget = fact("current_marketing_budget_try");
  const margin = fact("contribution_margin_pct") / 100;
  const raised = budget * 1.3;
  const halved = budget - formSpend / 2;
  const estimate = socialSales - ((socialLeads - formLeads) * beforeSales) / beforeLeads;
  const perSale = socialRevenue / socialSales;
  const breakEven = formSpend / (perSale * margin);
  const free =
    fact("available_cash_try") +
    fact("forecast_collections_try") -
    fact("committed_outflows_next_month_try");
  const share = (spent: number, income: number) => (100 * (income * margin - spent)) / income;
  const cash = (spent: number, lost: number) => free - (spent - budget) - lost * perSale;
  const cpl = spend / leads;
  const tr = (value: number, digits = 0) =>
    value.toLocaleString("tr-TR", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  const pct = (value: number, digits: number) =>
    `${value < 0 ? "-" : ""}%${tr(Math.abs(value), digits)}`;
  const capacity = (value: number) => pct((100 * value) / MONTHLY_CAPACITY, 1);
  const volumes = [budget / cpl, raised / cpl, leads - formLeads / 2];
  return [
    tr(cpl, 2),
    ...volumes.flatMap((value) => [tr(value), capacity(value)]),
    tr(estimate, 1),
    tr(breakEven, 1),
    tr(halved, 1),
    pct((100 * formSpend) / 2 / budget, 1),
    pct(share(budget, revenue), 2),
    pct(share(raised, revenue), 2),
    pct(share(halved, revenue - (breakEven / 2) * perSale), 2),
    pct(share(halved, revenue - (estimate / 2) * perSale), 2),
    tr(estimate / 2, 1),
    tr(breakEven / 2, 1),
    tr(cash(budget, 0)),
    tr(cash(raised, 0)),
    tr(cash(halved, breakEven / 2)),
    tr(cash(halved, estimate / 2)),
    tr((raised / (margin - MIN_CONTRIBUTION_PCT / 100) - revenue) / (revenue / allSales), 1),
  ];
}

test("top management gets every figure of the plan", async () => {
  const figures = expectedFigures();
  expect(figures).toEqual([
    "160,04",
    "14.996",
    "%94,9",
    "19.495",
    "%123,4",
    "11.937",
    "%75,6",
    "140,3",
    "203,5",
    "2.174.292,5",
    "%9,4",
    "%9,86",
    "-%5,18",
    "%10,70",
    "%11,98",
    "70,2",
    "101,7",
    "5.409.150",
    "4.689.150",
    "5.258.678",
    "5.375.413",
    "363,7",
  ]);
  const chunks = await simulate("top_management");
  const text = textOf(chunks);
  for (const figure of figures) expect(text).toContain(figure);
  for (const rounded of [
    "yaklaşık 203 gerekiyordu",
    "yaklaşık 360 ek satış",
    "480 bin TL",
    "70-100",
  ])
    expect(text).toContain(rounded);
  const [table] = chartsOf(chunks);
  expect(table).toMatchObject({
    type: "table",
    rows: [
      ["Sabit bütçe", "%9,86, sağlanmıyor", "5,41 milyon TL, sağlanıyor", "%95"],
      [
        "%30 artış",
        "-%5,18, sağlanmıyor",
        "4,69 milyon TL, sağlanmıyor",
        "%123, kapasite aşılıyor",
      ],
      [
        "Hızlı Form yarıya (tahmin)",
        "%10,7-12,0, sağlanıyor",
        "5,26-5,38 milyon TL, sağlanıyor",
        "%76",
      ],
    ],
  });
});

describe("conditions of the recommendation", () => {
  const changed = (database: "company" | "finance", sql: string) => {
    const copy = loadDatabases();
    copy[database].exec(sql);
    return { company: asD1(copy.company), finance: asD1(copy.finance) };
  };
  const report = async (role: Role, databases: Parameters<typeof run>[3]) => {
    const chunks = await simulate(role, databases);
    expect(attempts(chunks)).toEqual(["simulation", "rules"]);
    const visible = shown(chunks);
    expect(textOf(visible)).toContain("## Kural tabanlı rapor");
    expect(textOf(chunks)).not.toContain("Ne yapılmalı?");
    expect(ofType(visible, "data-chart")).toEqual([]);
  };
  const recommends = async (role: Role, databases: Parameters<typeof run>[3]) => {
    const chunks = await simulate(role, databases);
    expect(attempts(chunks)).toEqual(["simulation"]);
    expect(textOf(chunks)).toContain("artırmayın");
    return textOf(chunks);
  };

  test.each([
    [
      "a form too cheap for halving it to save the share",
      "company",
      "UPDATE ads_daily SET spend_try = spend_try / 100 WHERE campaign_name = 'Hizli Form'",
    ],
    [
      "a higher cash reserve",
      "finance",
      "UPDATE finance_facts SET value = 5300000 WHERE metric = 'minimum_cash_reserve_try'",
    ],
  ] as const)("%s stops it only for roles with finance access", async (_, database, sql) => {
    const databases = changed(database, sql);
    await report("top_management", databases);
    await report("finance", databases);
    await recommends("department_employee", databases);
  });

  const november = "date LIKE '2026-11%'";
  test.each([
    [
      "leads that did not rise",
      "UPDATE sales_monthly SET leads = leads + 6000 WHERE month = '2026-09' AND channel = 'arama'",
    ],
    [
      "sales that did not fall",
      "UPDATE sales_monthly SET sales = sales + 10 WHERE month = '2026-11' AND channel = 'arama'",
    ],
    [
      "a 4-hour rate that did not fall",
      `UPDATE operations_daily SET leads_within_4h = incoming_leads WHERE ${november}`,
    ],
    [
      "an activation rate that did not fall",
      `UPDATE product_daily SET activated_7d = new_customers WHERE ${november}`,
    ],
    [
      "a cost per lead that did not fall",
      "UPDATE marketing_monthly SET spend_try = spend_try / 2 WHERE month = '2026-09'",
    ],
    [
      "a form with no estimated sales",
      "UPDATE sales_monthly SET sales = sales * 2 WHERE month = '2026-09' AND channel = 'sosyal'",
    ],
    [
      "lost social leads that did not grow",
      "UPDATE lost_reasons_monthly SET lost_leads = 0 WHERE month = '2026-11' AND channel = 'sosyal'",
    ],
  ])("%s stops it for everyone", async (_, sql) => {
    const databases = changed("company", sql);
    await report("top_management", databases);
    await report("department_employee", databases);
  });

  test("a form that pays for itself stops it for roles with finance access", async () => {
    // September's social sales fall and search sales rise by the same, so total sales still fell.
    const databases = changed(
      "company",
      `UPDATE sales_monthly SET sales = sales - 121 WHERE month = '2026-09' AND channel = 'sosyal';
       UPDATE sales_monthly SET sales = sales + 121 WHERE month = '2026-09' AND channel = 'arama'`,
    );
    await report("top_management", databases);
    await report("finance", databases);
    await recommends("department_employee", databases);
  });

  test("a fixed budget that meets the share limit leaves out only that sentence", async () => {
    const databases = changed(
      "finance",
      "UPDATE finance_facts SET value = 61 WHERE metric = 'contribution_margin_pct'",
    );
    const text = await recommends("finance", databases);
    expect(text).not.toContain("hedefinin altında kalıyor");
    expect(await recommends("finance", undefined)).toContain("hedefinin altında kalıyor");
    expect(text).toContain("**Finans:** %30 artışın hedefi tutturması için");
  });

  test("an increase that breaks only the cash limit asks for no extra sales", async () => {
    const databases = changed(
      "finance",
      "UPDATE finance_facts SET value = 80 WHERE metric = 'contribution_margin_pct'",
    );
    const text = await recommends("finance", databases);
    expect(text).toContain(
      "**Finans:** %30 artış, ay sonu nakdi asgari rezervin altına indiriyor.",
    );
    expect(text).not.toContain("ek satış gerekiyor");
    expect(text).not.toContain("gereken ek satış");
  });

  test("too many leads even with the form halved stops it for everyone", async () => {
    const databases = changed(
      "company",
      "UPDATE marketing_monthly SET leads = leads * 14 / 10 WHERE month = '2026-11'",
    );
    await report("top_management", databases);
    await report("department_employee", databases);
  });

  test("a cut above 10% leaves out only the sentence about the rule", async () => {
    const databases = changed(
      "company",
      "UPDATE ads_daily SET spend_try = spend_try * 12 / 10 WHERE campaign_name = 'Hizli Form'",
    );
    const text = await recommends("top_management", databases);
    expect(text).not.toContain("sınırın altında kalıyor");
    expect(text).toContain("CEO onayı ister (STR-04)");
  });
});

test("the constants in the code stand in the source documents", async () => {
  expect(DOCUMENTS.strategy).toContain(`en az %${MIN_CONTRIBUTION_PCT}'u`);
  expect(DOCUMENTS.strategy).toContain("%10'u aşan değişiklik: CEO onayı");
  expect(DOCUMENTS.operations_report).toContain(`${MONTHLY_CAPACITY.toLocaleString("tr-TR")} lead`);
  expect(DOCUMENTS.operations_report).toContain(`%${SLA_TARGET_PCT}'ına`);
  expect(DOCUMENTS.technology_report).toContain("2027-01-18");
  expect(DOCUMENTS.meeting_notes).toContain("%25 artırıldı");
  expect(DOCUMENTS.meeting_notes).toContain("satış %9 arttı");
  const text = textOf(await simulate("top_management"));
  for (const used of [
    "%10'u aştığı",
    "hedef %90",
    "18 Ocak 2027",
    "%25 daha yüksek bütçeyle satış %9 arttı",
  ])
    expect(text).toContain(used);
});

test("the employee gets their own figures, on November's spend", async () => {
  const chunks = await simulate("department_employee");
  const [table] = chartsOf(chunks);
  expect(table).toMatchObject({
    rows: [
      ["Kasım harcaması", "%95"],
      ["%30 artış", "%124, kapasite aşılıyor"],
      ["Hızlı Form yarıya (tahmin)", "%76"],
    ],
  });
  const text = textOf(chunks);
  expect(text).toContain("Form tahminen 140 satış getirdi.");
  expect(text).toContain("yaklaşık 70 satış kaybettirebilir");
  expect(text).toContain("beklenen yaklaşık 70 satışlık düşüşten daha fazla azalırsa");
  expect(text).not.toContain("Satış azalırsa");
  expect(text).not.toContain("Sabit bütçe");
});

test("the finance role gets nothing from the meeting notes", async () => {
  const chunks = await simulate("finance");
  const documents = ofType(chunks, "data-evidence").map(
    (chunk) => (chunk.data as { document?: string }).document,
  );
  expect(documents).toContain("finance_assumptions");
  expect(documents).not.toContain("meeting_notes");
  expect(JSON.stringify(chunks)).not.toMatch(/MTG-|meeting_notes|Nisan/);
});

describe("pause", () => {
  test("of 0 starts no timer", async () => {
    vi.useFakeTimers();
    try {
      // Would never settle if a step waited, because no timer is advanced.
      expect(attempts(await simulate("finance"))).toEqual(["simulation"]);
    } finally {
      vi.useRealTimers();
    }
  });

  test("ends at once after an abort, also for the steps still to come", async () => {
    const running = new AbortController();
    const waiting = pause(60_000, running.signal);
    running.abort();
    await waiting;

    const gone = new AbortController();
    setTimeout(() => gone.abort(), 20);
    const options = { simulation: { pauseMs: 60_000 }, signal: gone.signal, recordings: {} };
    const chunks = await run("finance", { questionId: "budget-30" }, options);
    expect(attempts(chunks)).toEqual(["simulation"]);
  });
});

test("no eval and no agent imports the rules written from the owner's reasoning", () => {
  for (const folder of ["evals", "src/server/agents"]) {
    const files = readdirSync(join(root, folder), { recursive: true, encoding: "utf8" }).filter(
      (file) => file.endsWith(".ts"),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const source = readFileSync(join(root, folder, file), "utf8");
      expect(source).not.toContain("budget-simulation");
      expect(source).not.toContain("rule-answers");
    }
  }
});
