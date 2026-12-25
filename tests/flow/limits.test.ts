import { afterEach, expect, test, vi } from "vitest";
import { createFallbackModel } from "../../src/server/agents/models.ts";
import { FALLBACK_MODEL, USD_PER_NEURON } from "../../src/server/config.ts";
import { createLimiter } from "../../src/server/limits.ts";
import { appDatabase } from "../helpers/app.ts";
import { asD1 } from "../helpers/d1.ts";
import { mockModel, mockModels, query } from "../helpers/model.ts";
import { attempts, ofType, run, shown } from "../helpers/team.ts";
import { fakeAi } from "../helpers/workers-ai.ts";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

vi.spyOn(console, "log").mockImplementation(() => {});

function counters() {
  const db = appDatabase();
  const APP_DB = asD1(db);
  // The tests spend around this budget, whatever production allows.
  db.prepare("UPDATE settings SET value = 1 WHERE key = 'gemini_daily_budget_usd'").run();
  return {
    limiter: (session = "session-1") => createLimiter(APP_DB, session),
    set: (key: string, value: number) =>
      db.prepare("UPDATE settings SET value = ? WHERE key = ?").run(value, key),
    spend: (costUsd: number, neurons: number, session = "other") =>
      db
        .prepare("INSERT INTO usage_daily VALUES (?, ?, 0, ?, ?)")
        .run(new Date().toISOString().slice(0, 10), session, costUsd, neurons),
    usage: () => db.prepare("SELECT * FROM usage_daily ORDER BY user_id").all(),
    active: () => db.prepare("SELECT * FROM active_runs").all(),
  };
}

const reserved = async (limiter: ReturnType<typeof createLimiter>) => {
  const result = await limiter.reserve();
  if ("refused" in result) throw new Error(result.refused);
  return result;
};

const answer = "Kasım ayında tablo karışık. ".repeat(10);
const gemini = () =>
  mockModels(
    () => ({ text: answer }),
    () => ({}),
  ).settings;
const broken = () =>
  mockModels(
    () => ({ text: answer, error: true }),
    () => ({}),
  ).settings;
const gemma = (text = "Yedek modelin yanıtı.") => {
  const model = mockModel(() => ({ text }), FALLBACK_MODEL);
  return { model, fallback: { id: FALLBACK_MODEL, model } };
};
const free = { question: "Kasım nasıl geçti?" };
const textOf = (chunks: Parameters<typeof shown>[0]) =>
  ofType(shown(chunks), "text-delta")
    .map((chunk) => chunk.delta)
    .join("");

test("the daily limit counts one session and leaves the others alone", async () => {
  const { limiter, set, usage } = counters();
  set("daily_question_limit", 2);
  for (let i = 0; i < 2; i++) await (await reserved(limiter())).release({ costUsd: 0, neurons: 0 });
  expect(await limiter().reserve()).toEqual({ refused: "daily" });
  await (await reserved(limiter("session-2"))).release({ costUsd: 0.25, neurons: 3 });
  expect(usage()).toMatchObject([
    { user_id: "session-1", questions: 2, cost_usd: 0 },
    { user_id: "session-2", questions: 1, cost_usd: 0.25, neurons: 3 },
  ]);
});

test("only one of two simultaneous requests takes the last place", async () => {
  const { limiter, set, usage, active } = counters();
  set("max_active_runs", 1);
  const results = await Promise.all([limiter("a").reserve(), limiter("b").reserve()]);
  expect(results.filter((result) => "release" in result)).toHaveLength(1);
  expect(results.filter((result) => "refused" in result)).toEqual([{ refused: "busy" }]);
  expect(active()).toHaveLength(1);
  // The refused question is not counted.
  expect(usage()).toHaveLength(1);
});

test("a run left behind by a crash stops counting once two full attempts would be over", async () => {
  const { limiter, set, active } = counters();
  set("max_active_runs", 1);
  vi.useFakeTimers({ now: new Date("2026-12-01T10:00:00Z") });
  await reserved(limiter());
  vi.setSystemTime(new Date("2026-12-01T10:10:00Z"));
  expect(await limiter().reserve()).toEqual({ refused: "busy" });
  vi.setSystemTime(new Date("2026-12-01T10:12:00Z"));
  await reserved(limiter());
  expect(active()).toHaveLength(1);
});

test("daily budgets are the totals of all sessions, so new cookies do not help", async () => {
  const { limiter, spend } = counters();
  expect(await limiter().budgets()).toEqual({ gemini: true, gemma: true });
  spend(0.6, 4000, "a");
  spend(0.4, 4000, "b");
  expect(await limiter("fresh").budgets()).toEqual({ gemini: false, gemma: false });
});

test("a live answer is counted with its cost and the run is released", async () => {
  const { limiter, usage, active } = counters();
  const chunks = await run("top_management", free, { models: gemini(), limiter: limiter() });
  expect(attempts(chunks)).toEqual(["live"]);
  expect(active()).toHaveLength(0);
  // One Helium call of 1000 input and 100 output tokens.
  expect(usage()).toMatchObject([{ questions: 1, cost_usd: 0.00225, neurons: 0 }]);
});

test.each([
  ["before any text", ""],
  ["after partial text", answer],
])("Gemma answers afresh when Gemini fails %s", async (_, partial) => {
  const { limiter, usage, active } = counters();
  const models = mockModels(
    () => ({ text: partial, error: true }),
    () => ({}),
  ).settings;
  const { model, fallback } = gemma();
  const chunks = await run("top_management", free, { models, fallback, limiter: limiter() });

  expect(attempts(chunks)).toEqual(["live", "live"]);
  expect(shown(chunks)[0]).toMatchObject({ data: { model: FALLBACK_MODEL } });
  expect(textOf(chunks)).toBe("Yedek modelin yanıtı.");
  // Nothing of the failed conversation is handed on.
  expect(model.doStreamCalls[0]?.prompt.map((message) => message.role)).toEqual(["system", "user"]);
  expect(active()).toHaveLength(0);
  const [row] = usage() as { neurons: number }[];
  expect(row?.neurons).toBeCloseTo((1000 * 0.1 + 100 * 0.3) / 1e6 / USD_PER_NEURON);
});

test("an empty answer counts as a failure", async () => {
  const empty = mockModels(
    () => ({ text: "" }),
    () => ({}),
  ).settings;
  const { fallback } = gemma();
  const chunks = await run("top_management", free, { models: empty, fallback });
  expect(textOf(chunks)).toBe("Yedek modelin yanıtı.");
});

test("when both models fail the recording answers, without one the rules do", async () => {
  const fallback = gemma("").fallback;
  const recording = {
    questionId: "leads-vs-sales",
    role: "top_management",
    model: "gemini-helium",
    recordedAt: "2026-12-01",
    dataVersion: (await import("../../src/server/config.ts")).DATA_VERSION,
    steps: [],
    evidence: [],
    text: "Kayıtlı metin.",
  };
  const request = { questionId: "leads-vs-sales", rerun: true };
  const recorded = await run("top_management", request, {
    models: broken(),
    fallback,
    recordings: { "/leads-vs-sales.top_management.json": recording },
  });
  expect(attempts(recorded)).toEqual(["live", "live", "recorded"]);
  expect(textOf(recorded)).toBe("Kayıtlı metin.");

  const rules = await run("top_management", request, {
    models: broken(),
    fallback,
    recordings: {},
  });
  expect(attempts(rules)).toEqual(["live", "live", "rules"]);
  expect(textOf(rules).length).toBeGreaterThan(100);
});

test("a spent Gemini budget goes straight to Gemma", async () => {
  const { limiter, spend } = counters();
  spend(1, 0);
  const models = mockModels(
    () => ({ text: answer }),
    () => ({}),
  );
  const { fallback } = gemma();
  const chunks = await run("top_management", free, {
    models: models.settings,
    fallback,
    limiter: limiter(),
  });
  expect(attempts(chunks)).toEqual(["live"]);
  expect(models.orchestrator.doStreamCalls).toHaveLength(0);
  expect(textOf(chunks)).toBe("Yedek modelin yanıtı.");
});

test("with both budgets spent no model is asked and the user is told why", async () => {
  const { limiter, spend, usage } = counters();
  spend(1, 8000);
  const { model, fallback } = gemma();
  const options = { models: gemini(), fallback, limiter: limiter(), recordings: {} };

  const typed = await run("top_management", free, options);
  expect(attempts(typed)).toEqual(["rules"]);
  expect(textOf(typed)).toContain("Bugünkü yapay zekâ bütçesi doldu.");

  const ready = await run("top_management", { questionId: "leads-vs-sales" }, options);
  expect(textOf(ready)).toContain("Kural tabanlı rapor gösteriliyor.");
  expect(model.doStreamCalls).toHaveLength(0);
  expect(usage()).toHaveLength(1);
});

test.each([
  ["daily_question_limit", "Bugünkü kişisel soru sınırınıza ulaştınız."],
  ["max_active_runs", "Şu anda aynı anda çok fazla soru yanıtlanıyor."],
])("free text explains the limit %s", async (key, explanation) => {
  const { limiter, set } = counters();
  set(key, 0);
  const chunks = await run("top_management", free, { models: gemini(), limiter: limiter() });
  expect(attempts(chunks)).toEqual(["rules"]);
  expect(textOf(chunks)).toContain(explanation);
});

test("recorded answers are free and never blocked", async () => {
  const { limiter, set, spend, usage } = counters();
  set("daily_question_limit", 0);
  spend(1, 8000);
  const { DATA_VERSION } = await import("../../src/server/config.ts");
  const chunks = await run(
    "top_management",
    { questionId: "leads-vs-sales" },
    {
      models: gemini(),
      limiter: limiter(),
      recordings: {
        "/leads-vs-sales.top_management.json": {
          questionId: "leads-vs-sales",
          role: "top_management",
          model: "gemini-helium",
          recordedAt: "2026-12-01",
          dataVersion: DATA_VERSION,
          steps: [],
          evidence: [],
          text: "Kayıtlı metin.",
        },
      },
    },
  );
  expect(attempts(chunks)).toEqual(["recorded"]);
  expect(textOf(chunks)).toBe("Kayıtlı metin.");
  expect(usage()).toHaveLength(1);
});

test("a disconnect stops the models, releases the run and starts no fallback", async () => {
  const { limiter, active, usage } = counters();
  const browser = new AbortController();
  const models = mockModels(
    () => {
      browser.abort();
      return { text: answer };
    },
    () => ({}),
  ).settings;
  const { model, fallback } = gemma();
  const chunks = await run("top_management", free, {
    models,
    fallback,
    limiter: limiter(),
    signal: browser.signal,
  });
  expect(attempts(chunks)).toEqual(["live"]);
  expect(model.doStreamCalls).toHaveLength(0);
  expect(active()).toHaveLength(0);
  expect(usage()).toMatchObject([{ questions: 1 }]);
});

test("a run that breaks is still released", async () => {
  const { limiter, active } = counters();
  const unusable = { company: null, finance: null } as never;
  const models = mockModels(
    () => ({ calls: [["ask_expert", {}]] }),
    () => ({ calls: [query("SELECT 1")] }),
  ).settings;
  await run("top_management", free, { models, limiter: limiter() }, unusable);
  expect(active()).toHaveLength(0);
});

test("the fallback asks Gemma through Workers AI with thinking off and runs its tools", async () => {
  const { AI, requests } = fakeAi((_, turn) =>
    turn === 0
      ? { calls: [["run_query", { database: "company", sql: "SELECT 1 AS n", purpose: "Sayım" }]] }
      : { text: "Gemma yanıtı." },
  );
  const fallback = createFallbackModel({ AI });
  const chunks = await run("top_management", free, { fallback });

  expect(textOf(chunks)).toBe("Gemma yanıtı.");
  expect(ofType(chunks, "data-evidence")).toHaveLength(1);
  expect(requests).toHaveLength(2);
  expect(requests[0]?.model).toBe(FALLBACK_MODEL);
  expect(requests[0]?.input.chat_template_kwargs).toEqual({ enable_thinking: false });
});

test("there is no fallback without the binding", () => {
  expect(createFallbackModel({})).toBeNull();
});
