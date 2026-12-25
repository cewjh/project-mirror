import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Options } from "../../src/server/answer/answer-question.ts";
import { DATA_VERSION, FALLBACK_MODEL } from "../../src/server/config.ts";
import { createLimiter } from "../../src/server/limits.ts";
import { appDatabase } from "../helpers/app.ts";
import { asD1 } from "../helpers/d1.ts";
import { askExpert, mockModel, mockModels, query, resultsOf } from "../helpers/model.ts";
import { run } from "../helpers/team.ts";

let lines: string[] = [];
beforeEach(() => {
  lines = [];
  vi.spyOn(console, "log").mockImplementation((line) => void lines.push(line));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const FREE = { question: "GIZLI-SORU kaç satış var?" };
const READY = { questionId: "leads-vs-sales" };
const recordings = {
  "/leads-vs-sales.top_management.json": {
    questionId: "leads-vs-sales",
    role: "top_management",
    model: "gemini-helium",
    recordedAt: "2026-12-01",
    dataVersion: DATA_VERSION,
    steps: [],
    evidence: [],
    text: "GIZLI-YANIT",
  },
};

const answering = (text = "GIZLI-YANIT") =>
  mockModels(
    () => ({ text }),
    () => ({}),
  ).settings;
const broken = () =>
  mockModels(
    () => ({ text: "GIZLI-YANIT", error: true }),
    () => ({}),
  ).settings;
const gemma = (text: string) => ({
  id: FALLBACK_MODEL,
  model: mockModel(() => ({ text }), FALLBACK_MODEL),
});

function limiter(change = "") {
  const db = appDatabase();
  if (change) db.exec(change);
  return createLimiter(asD1(db), "session-1");
}
const setting = (key: string, value: number) =>
  limiter(`UPDATE settings SET value = ${value} WHERE key = '${key}'`);

/** Runs one question and returns its only log line. */
async function summaryOf(request: object, options: Options, dbs?: Parameters<typeof run>[3]) {
  await run("top_management", request, options, dbs);
  expect(lines).toHaveLength(1);
  return JSON.parse(lines[0] ?? "");
}

test.each<[string, string, string | null, object, () => Options]>([
  ["the team", "live", null, FREE, () => ({ models: answering() })],
  [
    "the fallback after a failure",
    "fallback",
    "failed",
    FREE,
    () => ({ models: broken(), fallback: gemma("GIZLI-YANIT") }),
  ],
  ["the fallback without a key", "fallback", "no_model", FREE, () => ({ fallback: gemma("Ek") })],
  [
    "the fallback with a spent budget",
    "fallback",
    "budget",
    FREE,
    () => ({
      models: answering(),
      fallback: gemma("Ek"),
      limiter: setting("gemini_daily_budget_usd", 0),
    }),
  ],
  ["a recording", "recorded", null, READY, () => ({ models: answering(), recordings })],
  [
    "a recording after a failure",
    "recorded",
    "failed",
    { ...READY, rerun: true },
    () => ({ models: broken(), recordings }),
  ],
  ["the rule report", "rules", "no_model", READY, () => ({ recordings: {} })],
  [
    "the rule report at the daily limit",
    "rules",
    "daily",
    READY,
    () => ({
      models: answering(),
      recordings: {},
      limiter: setting("daily_question_limit", 0),
    }),
  ],
  [
    "an explanation when too many run",
    "explanation",
    "busy",
    FREE,
    () => ({ models: answering(), limiter: setting("max_active_runs", 0) }),
  ],
  ["an explanation without a model", "explanation", "no_model", FREE, () => ({})],
])("%s writes one line", async (_, path, reason, request, options) => {
  const line = await summaryOf(request, { ...options(), runId: "run-1" });
  expect(line).toMatchObject({
    runId: "run-1",
    role: "top_management",
    question: "questionId" in request ? "leads-vs-sales" : "free",
    path,
    reason,
  });
  expect(line.firstTextMs).toBeGreaterThanOrEqual(0);
  expect(line.durationMs).toBeGreaterThanOrEqual(line.firstTextMs);
  expect(lines[0]).not.toContain("GIZLI");
});

test("the line counts failed queries, also when the expert recovers", async () => {
  const models = mockModels(
    (options) =>
      resultsOf(options).length ? { text: "GIZLI-YANIT" } : { calls: [askExpert("sales")] },
    (options) => {
      const turn = resultsOf(options).length;
      if (turn === 0) return { calls: [query("SELECT GIZLI_KOLON FROM sales_monthly")] };
      if (turn === 1) return { calls: [query("SELECT SUM(sales) FROM sales_monthly")] };
      return { text: "GIZLI-GORUS" };
    },
  ).settings;
  const line = await summaryOf(FREE, { models });
  expect(line).toMatchObject({
    path: "live",
    reason: null,
    error: null,
    experts: ["sales"],
    tools: { ask_expert: 1, run_query: 2 },
    failedTools: { run_query: 1 },
    calls: 5,
    inputTokens: 5000,
    outputTokens: 500,
    failures: {},
  });
  expect(lines[0]).not.toMatch(/GIZLI|SELECT/);
});

test("the first text is that of the kept answer, not of a failed attempt", async () => {
  const slow = mockModel(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
    return { text: "Yedek" };
  }, FALLBACK_MODEL);
  const fallback = { id: FALLBACK_MODEL, model: slow };
  const long = "Uzun bir yanıt. ".repeat(40);
  const models = mockModels(
    () => ({ text: long, error: true }),
    () => ({}),
  ).settings;
  const line = await summaryOf(FREE, { models, fallback });
  expect(line.firstTextMs).toBeGreaterThanOrEqual(50);
});

test("a gone browser and a broken report still write the line", async () => {
  const browser = new AbortController();
  const models = mockModels(
    () => {
      browser.abort();
      return { text: "GIZLI-YANIT" };
    },
    () => ({}),
  ).settings;
  const gone = await summaryOf(FREE, { models, signal: browser.signal });
  expect(gone).toMatchObject({ path: "none", reason: "disconnected" });

  lines = [];
  const unusable = { company: null, finance: null } as never;
  const failed = await summaryOf(READY, { recordings: {} }, unusable);
  expect(failed).toMatchObject({ path: "none", reason: "no_model" });
  expect(failed.error).toEqual(expect.any(String));
});
