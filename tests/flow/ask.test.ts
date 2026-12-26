import { expect, test } from "vitest";
import { answerQuestion } from "../../src/server/answer/answer-question.ts";
import { findRecorded } from "../../src/server/answer/recorded.ts";
import { DATA_VERSION } from "../../src/server/config.ts";
import type { Limiter } from "../../src/server/limits.ts";
import { askRequestSchema, visibleParts } from "../../src/shared/ask.ts";
import { chartSchema } from "../../src/shared/chart.ts";
import { APP_DB, post, sessionOf } from "../helpers/app.ts";
import { asD1 } from "../helpers/d1.ts";
import { loadDatabases } from "../helpers/databases.ts";
import { mockModels } from "../helpers/model.ts";
import { chunksOf, messageParts, textOf } from "../helpers/stream.ts";
import { attempts, ofType, run, shown } from "../helpers/team.ts";

const loaded = loadDatabases();
const databases = { company: asD1(loaded.company), finance: asD1(loaded.finance) };
const env = { APP_DB, COMPANY_DB: databases.company, FINANCE_DB: databases.finance };

async function ask(userId: string, body: object) {
  const cookie = await sessionOf(userId, env);
  return post("/api/ask", { question: "Soru", ...body }, env, { cookie });
}

test("the stream starts with the attempt and keeps steps, evidence, and text in order", async () => {
  const response = await ask("yonetim", { questionId: "november-sales" });
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  const chunks = await chunksOf(response);
  const query = ["data-step", "data-evidence", "data-step"];
  expect(chunks.map((chunk) => chunk.type)).toEqual([
    "start",
    "data-attempt",
    ...query,
    ...query,
    // The platform's figure, which only the short answer needs, and its chart.
    ...query,
    "data-chart",
    "text-start",
    "text-delta",
    "text-end",
    "finish",
  ]);
  expect(chunks[1].data).toEqual({ mode: "rules", model: null });
  expect(chunks[2].data.status).toBe("running");
  expect(chunks[4]).toMatchObject({ id: chunks[2].id, data: { status: "done" } });
  expect(chunks[3].data).toMatchObject({
    kind: "query",
    columns: ["month", "leads", "sales", "revenue", "open_leads"],
  });
  expect(chunks[3].data.rows).toHaveLength(6);
  expect(chunks[3].data.rows[5].slice(0, 3)).toEqual(["2026-11", 15031, 1198]);
  expect(chunks[3].data.sql).toContain("sales_monthly");
  expect(chunks[3].data.notes).toEqual([
    "PIP: 30 Kasım'da 2.594 lead açıktı, kaçının satın alacağı bilinmiyor. Alanlar sonraki ayların satışına yazılır.",
  ]);
  expect(textOf(chunks)).toContain("| Kasım | 15.031 | 1.198 | 4.786.863 |");
});

test.each(["yonetim", "finans"])("%s sees the December figures of the plan", async (userId) => {
  const chunks = await chunksOf(await ask(userId, { questionId: "budget-30" }));
  const text = textOf(chunks);
  for (const figure of [
    "= 5.409.150 TL",
    "= 4.689.150 TL",
    "14.996 lead",
    "19.495 lead",
    "15.800 (OPS-01)",
    "= %9,86",
    "= -%5,18",
    "= %9,75",
    "%70,6'ya düştü, hedef %90 (OPS-02)",
    "= %95,1",
  ]) {
    expect(text).toContain(figure);
  }
  // The limits and whether they are met, as the table says them.
  const [table] = chunks.filter((chunk) => chunk.type === "data-chart");
  expect(table.data.columns).toContain("Ay sonu nakit (en az 5 milyon TL)");
  expect(table.data.columns).toContain("Reklam sonrası kalan pay (en az %10)");
  expect(table.data.rows.slice(0, 2)).toEqual([
    ["Sabit bütçe", "%9,86, sağlanmıyor", "5,41 milyon TL, sağlanıyor", "%95"],
    ["%30 artış", "-%5,18, sağlanmıyor", "4,69 milyon TL, sağlanmıyor", "%123, kapasite aşılıyor"],
  ]);
});

const budget = { questionId: "budget-30" };
const simulation = { pauseMs: 0 };

test.each(["top_management", "finance"] as const)(
  "the %s budget report keeps the December figures of the plan",
  async (role) => {
    const chunks = await run(role, budget, { recordings: {} });
    expect(attempts(chunks)).toEqual(["rules"]);
    const text = textOf(chunks);
    for (const figure of [
      "5.409.150 TL | en az 5.000.000 TL | Sağlanıyor",
      "4.689.150 TL | en az 5.000.000 TL | Sağlanmıyor",
      "yaklaşık 14.996 | en fazla 15.800 (OPS-01) | Sağlanıyor",
      "yaklaşık 19.495 | en fazla 15.800 (OPS-01) | Sağlanmıyor",
      "%9,86 | en az %10 | Sağlanmıyor",
      "-%5,18 | en az %10 | Sağlanmıyor",
      "%9,75 | en az %10 | Sağlanmıyor",
      "%70,6 | en az %90 | Sağlanmıyor",
      "%95,1",
    ]) {
      expect(text).toContain(figure);
    }
  },
);

test.each([
  ["top_management", 6, 23, 9, 5],
  ["finance", 6, 22, 9, 4],
  ["department_employee", 5, 19, 8, 3],
] as const)("the simulation for %s runs like a live answer", async (role, experts, ...counts) => {
  const chunks = await run(role, budget, { simulation, recordings: {} });
  expect(attempts(chunks)).toEqual(["simulation"]);
  const steps = new Map(ofType(chunks, "data-step").map((chunk) => [chunk.id, chunk.data]));
  const evidence = ofType(chunks, "data-evidence").map(
    (chunk) => (chunk.data as { kind: string }).kind,
  );
  const of = (kind: string) => evidence.filter((each) => each === kind).length;
  expect([steps.size, of("query"), of("document")]).toEqual(counts);
  expect([...steps.values()].map((step) => step?.status)).toEqual(Array(steps.size).fill("done"));

  // Every expert is asked before the first one has answered.
  const asked = new Set(
    ofType(chunks, "data-step")
      .filter((chunk) => /uzmanına .* soruyor/.test((chunk.data as { purpose: string }).purpose))
      .map((chunk) => chunk.id),
  );
  expect(asked.size).toBe(experts);
  const states = ofType(chunks, "data-step")
    .filter((chunk) => asked.has(chunk.id))
    .map((chunk) => chunk.data?.status);
  expect(states.slice(0, experts)).toEqual(Array(experts).fill("running"));

  const charts = ofType(chunks, "data-chart").map((chunk) => chartSchema.parse(chunk.data));
  expect(charts.map((chart) => chart.type)).toEqual(["table", "conflict", "chain"]);
  const [headline = "", second] = textOf(chunks).split("\n\n");
  expect(headline.length).toBeLessThanOrEqual(200);
  expect(headline).toContain("bütçeyi %30 artırmayın");
  expect(second).toContain("Bu cevapta yapay zekâ kullanılmadı.");
});

test("after a failed live attempt the browser shows only the simulation", async () => {
  const models = mockModels(
    () => ({ text: "Uzun bir ara not. ".repeat(20), error: true }),
    () => ({ text: "x" }),
  );
  const options = { models: models.settings, simulation, recordings: {} };
  const chunks = await run("finance", budget, options);
  expect(attempts(chunks)).toEqual(["live", "simulation"]);
  const parts = JSON.stringify(visibleParts(await messageParts(chunks)));
  expect(parts).toContain("yapay zekâ kullanılmadı");
  expect(parts).not.toContain("Uzun bir ara not.");
});

test.each([
  ["november-sales", 2],
  ["leads-vs-sales", 4],
  ["december-capacity", 2],
  ["cash-reserve", 1],
])(
  "without the simulation option %s has no short answer, chart, or extra query",
  async (questionId, queries) => {
    const models = mockModels(
      () => ({ text: "x", error: true }),
      () => ({ text: "x" }),
    );
    for (const options of [{}, { models: models.settings }]) {
      const chunks = await run("finance", { questionId }, { ...options, recordings: {} });
      const visible = shown(chunks);
      expect(textOf(visible).startsWith("## Kural tabanlı rapor")).toBe(true);
      expect(textOf(visible)).not.toContain("Bu cevapta yapay zekâ kullanılmadı.");
      expect(ofType(chunks, "data-chart")).toEqual([]);
      expect(ofType(visible, "data-evidence")).toHaveLength(queries);
    }
  },
);

test("after a failed live attempt the browser shows only the short answer and report", async () => {
  const models = mockModels(
    () => ({ text: "Uzun bir ara not. ".repeat(20), error: true }),
    () => ({ text: "x" }),
  );
  const options = { models: models.settings, simulation, recordings: {} };
  const chunks = await run("finance", { questionId: "november-sales" }, options);
  expect(attempts(chunks)).toEqual(["live", "rules"]);
  const parts = JSON.stringify(visibleParts(await messageParts(chunks)));
  expect(parts).toContain("rule-chart-1");
  expect(parts).toContain("yapay zekâ kullanılmadı");
  expect(parts).not.toContain("Uzun bir ara not.");
});

test("at the daily limit the note above the short answer still names the report", async () => {
  const limiter: Limiter = {
    budgets: async () => ({ gemini: true, gemma: true }),
    reserve: async () => ({ refused: "daily" }),
  };
  const models = mockModels(
    () => ({ text: "x" }),
    () => ({ text: "x" }),
  );
  const options = { models: models.settings, limiter, simulation, recordings: {} };
  const chunks = await run("finance", { questionId: "cash-reserve" }, options);
  const note = ofType(chunks, "text-delta").find((chunk) => chunk.id === "note");
  expect(note?.delta).toContain("Kural tabanlı rapor gösteriliyor.");
  expect(textOf(chunks)).toContain("Bu cevapta yapay zekâ kullanılmadı.");
});

// The evals run like this: a simulated text must never be scored as a model's answer.
test("without the simulation option a failed live run ends in the rule report", async () => {
  const models = mockModels(
    () => ({ text: "Uzun bir ara not. ".repeat(20), error: true }),
    () => ({ text: "x" }),
  );
  const chunks = await run("finance", budget, { models: models.settings, recordings: {} });
  expect(attempts(chunks)).toEqual(["live", "rules"]);
  expect(textOf(shown(chunks))).toContain("## Kural tabanlı rapor");
  expect(textOf(chunks)).not.toContain("Ne yapılmalı?");
  expect(ofType(chunks, "data-chart")).toEqual([]);
});

test("at the daily limit the note names the simulation", async () => {
  const limiter: Limiter = {
    budgets: async () => ({ gemini: true, gemma: true }),
    reserve: async () => ({ refused: "daily" }),
  };
  const models = mockModels(
    () => ({ text: "x" }),
    () => ({ text: "x" }),
  );
  const chunks = await run("finance", budget, {
    models: models.settings,
    limiter,
    simulation,
    recordings: {},
  });
  const note = ofType(chunks, "text-delta").find((chunk) => chunk.id === "note");
  expect(note?.delta).toContain("Kural tabanlı simülasyon gösteriliyor.");
  const parts = JSON.stringify(visibleParts(await messageParts(chunks)));
  expect(parts).toContain("Kural tabanlı simülasyon gösteriliyor.");
});

test("a recording of the budget question still wins", async () => {
  const recorded = { ...recording, questionId: "budget-30" };
  const chunks = await run("finance", budget, {
    simulation,
    recordings: { "x/budget-30.finance.json": recorded },
  });
  expect(attempts(chunks)).toEqual(["recorded"]);
  expect(textOf(chunks)).toBe("Test metni");
});

test("free text without a model is explained, not an error", async () => {
  const response = await ask("finans", { question: "Ekim nasıldı?" });
  expect(response.status).toBe(200);
  const chunks = await chunksOf(response);
  expect(chunks[1].type).toBe("data-attempt");
  expect(textOf(chunks)).toContain("hazır sorulardan");
});

test("the request limits are enforced", async () => {
  const history = Array.from({ length: 6 }, () => ({ question: "a", answer: "b" }));
  for (const body of [{ question: "a".repeat(501) }, { question: " " }, { history }]) {
    expect((await ask("yonetim", body)).status).toBe(400);
  }
  expect(askRequestSchema.parse({ question: "a" }).history).toEqual([]);
});

// An in-test fixture: recordings in data/recorded come only from real runs.
const recording = {
  questionId: "november-sales",
  role: "finance",
  model: "test-model",
  recordedAt: "2026-12-01T10:00:00Z",
  dataVersion: DATA_VERSION,
  steps: [{ id: "s1", agent: "sales", purpose: "Test", status: "done" }],
  evidence: [
    {
      id: "e1",
      agent: "sales",
      kind: "query",
      sql: "SELECT 1",
      columns: ["1"],
      rows: [[1]],
      notes: [],
    },
  ],
  text: "Test metni",
};
const files = { "data/recorded/november-sales.finance.json": recording };

test("a recording is served only to its role and data version", () => {
  expect(findRecorded("november-sales", "finance", files)).toEqual(recording);
  expect(findRecorded("november-sales", "top_management", files)).toBeUndefined();
  expect(findRecorded("budget-30", "finance", files)).toBeUndefined();
  const stale = { "x/november-sales.finance.json": { ...recording, dataVersion: "1.0" } };
  expect(findRecorded("november-sales", "finance", stale)).toBeUndefined();
  const misnamed = { "x/november-sales.department_employee.json": recording };
  expect(findRecorded("november-sales", "department_employee", misnamed)).toBeUndefined();
  expect(findRecorded("november-sales", "finance", {})).toBeUndefined();
});

test("a recording is replayed unless the user asks for a new run", async () => {
  const request = askRequestSchema.parse({ question: "x", questionId: "november-sales" });
  const replay = async (rerun: boolean) => {
    const stream = answerQuestion("finance", { ...request, rerun }, databases, {
      recordings: files,
    });
    const chunks = [];
    for await (const chunk of stream ?? []) chunks.push(chunk);
    return chunks;
  };
  const chunks = await replay(false);
  expect(chunks.map((chunk) => chunk.type)).toEqual([
    "start",
    "data-attempt",
    "data-step",
    "data-evidence",
    "text-start",
    "text-delta",
    "text-end",
    "finish",
  ]);
  expect(chunks[1]).toMatchObject({ data: { mode: "recorded", model: "test-model" } });
  // Without a model a new run falls back to the recording again.
  expect((await replay(true))[1]).toMatchObject({ data: { mode: "recorded" } });
});
