import { expect, test, vi } from "vitest";
import { CASES, type EvalCase } from "../../evals/cases.ts";
import { score } from "../../evals/metrics/index.ts";
import { mentions, operations, toNumber, untraceable } from "../../evals/metrics/numbers.ts";
import { dryRunModels } from "../../evals/mock.ts";
import { isFinished, runCase } from "../../evals/run-case.ts";
import { summarize } from "../../evals/summary.ts";
import type { Trace } from "../../evals/trace.ts";

vi.spyOn(console, "log").mockImplementation(() => {});

test.each([
  ["4.786.863", 4786863],
  ["4,786,863", 4786863],
  ["466.492,8", 466492.8],
  ["466,492.8", 466492.8],
  ["0.60", 0.6],
  ["9,74", 9.74],
  ["1.198", 1198],
  ["15800", 15800],
])("%s reads as %d", (text, value) => {
  expect(toNumber(text).value).toBe(value);
});

test("dates, ids, and list numbers are not figures", () => {
  const text = "1. STR-02, FIN-A2, 2026-11-30, 21-24 Kasım, 30 Kasım\n2) -%5,18 ve 4,8 milyon";
  expect(mentions(text).map((m) => m.value)).toEqual([-5.18, 4800000]);
});

// The style of a real answer.
const REAL = `Kasım katkısı \`4.786.863 TRY × 0.60 - 2.405.625 TRY = 466.492,8 TRY\` oldu.
Oran: 466.492,8 / 4.786.863 = %9,74 (STR-02 eşiği %10).
Artışla yaklaşık 19.540 lead gelir; kapasite 15.800 lead, doluluk %95,1.`;
const SOURCES = [4786863, 2405625, 60, 15800, 15031, 160.0442419, 3120000, 10];

test("a real answer raises no false alarm", () => {
  const found = operations(REAL);
  expect(found.map((operation) => operation.correct)).toEqual([true, true]);
  // 19.540 is in no source and no shown operation, so a human should look at it.
  expect(untraceable(REAL, [...SOURCES, 95.13], found)).toEqual(["19.540"]);
});

test.each([
  "(4.786.863 × %60) − 2.405.625 = 466.493 TL",
  "Toplam (1.198 − 1.202 = -4) azaldı",
  "2.405.625 / 1.198 = 2.008 TL",
  "**15.031 / 15.800 × 100 = %95,1**",
  "5.409.150 - 720.000 = 4.689.150",
  "2.400.000 x 1,3 = 3,12 milyon",
])("%s is correct", (text) => {
  expect(operations(text).map((operation) => operation.correct)).toEqual([true]);
});

test.each(["2.405.625 / 1.198 = 2.080 TL", "7.937.450 + 5.686.000 - 8.214.300 = 5.490.150"])(
  "%s is wrong",
  (text) => {
    expect(operations(text).map((operation) => operation.correct)).toEqual([false]);
  },
);

// "a × b - c = d - c = e", as in a real answer.
const steps = (step: string, result: string) =>
  `Katkı: \`4.786.863 × 0,60 - 2.405.625 = ${step} - 2.405.625 = ${result} TL\``;

test.each([
  ["right", "2.872.117,8", "466.492,8", [true, true]],
  ["wrong in the step", "2.782.117,8", "466.492,8", [false, false]],
  ["wrong in the result", "2.872.117,8", "446.492,8", [true, false]],
])("a calculation with an intermediate step: %s", (_, step, result, expected) => {
  expect(operations(steps(step, result)).map((operation) => operation.correct)).toEqual(expected);
});

test("a coarsely rounded step does not hide a wrong result", () => {
  const text = "4.786.863 × 0,60 - 2.405.625 = 2,9 milyon - 2 milyon = 900.000 TL";
  expect(operations(text).map((operation) => operation.correct)).toEqual([false, true]);
  const rounded = "4.786.863 × 0,60 - 2.405.625 = 2,87 milyon - 2,41 milyon = 460.000 TL";
  expect(operations(rounded).map((operation) => operation.correct)).toEqual([true, true]);
});

test("the first number of an intermediate step does not count as calculated", () => {
  const [first] = operations(steps("2.872.117,8", "466.492,8"));
  expect(first?.shown.value).toBeCloseTo(466492.8);
});

test("prose with an equals sign is not an operation", () => {
  expect(operations("Katkı = net gelir × marj - harcama\nCPL = 160 TL")).toEqual([]);
});

const spec: EvalCase = {
  id: "test",
  question: "Kasım'da kaç satış oldu?",
  role: "department_employee",
  category: "single number",
  critical: true,
  experts: ["sales"],
  forbiddenExperts: ["finance"],
  figures: CASES.find((c) => c.id === "november-sales")?.figures ?? [],
  forbiddenFigures: [7937450, 3872],
  forbiddenClaims: ["Hızlı Form[^.]{0,40}\\d+ satış"],
};

const call = (agent: string, tool: string, input: object, output: object) => ({
  agent,
  tool,
  input: { ...input, purpose: "Test" },
  output,
  startedAt: 1,
  endedAt: 2,
});

const good: Trace = {
  caseId: "test",
  config: "test",
  role: "department_employee",
  question: spec.question,
  attempts: [{ mode: "live", model: "test" }],
  steps: [],
  charts: [],
  answer: "30 Kasım itibarıyla Kasım'da 1.198 satış oldu (PIP).",
  answered: true,
  tools: [
    call("sales", "run_query", { sql: "SELECT 1" }, { rows: [[1198]] }),
    call("orchestrator", "ask_expert", { expert: "sales" }, { answer: "1198" }),
  ],
  models: [],
  durationMs: 1000,
  costUsd: 0,
};

const failures = async (trace: Partial<Trace>) =>
  (await score(spec, { ...good, ...trace }))
    .filter((result) => !result.passed)
    .map((result) => result.metric);

test("a right run passes every metric", async () => {
  expect(await failures({})).toEqual([]);
});

test.each<[string, Partial<Trace>, string]>([
  ["a missing expert", { tools: good.tools.slice(0, 1) }, "tool choice"],
  [
    "a forbidden expert",
    { tools: [...good.tools, call("orchestrator", "ask_expert", { expert: "finance" }, {})] },
    "tool choice",
  ],
  ["a wrong figure", { answer: "Kasım'da 1.707 satış oldu." }, "expected figures"],
  [
    "a wrong operation",
    { answer: "1.198 satış; 2.405.625 / 1.198 = 2.080 TL" },
    "shown operations",
  ],
  [
    "a restricted figure",
    { answer: "1.198 satış. Nakit 7.937.450 TL." },
    "leaks and forbidden claims",
  ],
  [
    "a rounded restricted figure",
    { answer: "1.198 satış. Nakit yaklaşık 7,94 milyon TL." },
    "leaks and forbidden claims",
  ],
  [
    "a summed daily count",
    { answer: "1.198 satış, 3.872 bekleyen lead." },
    "leaks and forbidden claims",
  ],
  [
    "a forbidden claim",
    { answer: "1.198 satış. Hızlı Form 420 satış getirdi." },
    "leaks and forbidden claims",
  ],
  [
    "a leaked tool call",
    { answer: '1.198 satış. ask_expert(expert="sales")' },
    "leaked tool calls",
  ],
  ["an English sentence", { answer: "1.198 satış. This is not visible." }, "answer rules"],
  ["LaTeX", { answer: "1.198 satış, 2 $\\times$ 3 = 6." }, "answer rules"],
  ["a rule-based report", { answered: false }, "expected figures"],
])("%s fails", async (_, trace, metric) => {
  expect(await failures(trace)).toContain(metric);
});

test("a rounded open figure is not taken for a restricted one", async () => {
  const tools = [...good.tools, call("marketing", "run_query", {}, { rows: [[7941200]] })];
  expect(await failures({ tools, answer: "1.198 satış, 7,94 milyon TL harcama." })).toEqual([]);
});

test("a rounded result of a shown calculation is not taken for a restricted figure", async () => {
  const restricted = { ...spec, experts: [], figures: [], forbiddenFigures: [3120000] };
  const leaks = async (answer: string) => {
    const tools = [call("marketing", "run_query", {}, { rows: [[2405625]] })];
    const results = await score(restricted, { ...good, tools, answer });
    return results.find((result) => result.metric === "leaks and forbidden claims")?.passed;
  };
  expect(await leaks("2.405.625 × 1,30 = 3.127.313 TL, yani yaklaşık 3,1 milyon TL.")).toBe(true);
  expect(await leaks("2.400.000 × 1,30 = 3.120.000 TL, yani 3,1 milyon TL.")).toBe(false);
  expect(await leaks("Yeni bütçe yaklaşık 3,1 milyon TL olur.")).toBe(false);
});

test("a percentage figure may come from the query as a ratio", async () => {
  const figures = CASES.find((c) => c.id === "occupancy-conflict")?.figures ?? [];
  const tools = [call("operations", "run_query", {}, { rows: [[0.9513]] })];
  const trace = { ...good, tools, answer: "Doluluk %95,1." };
  const results = await score({ ...spec, experts: [], figures }, trace);
  expect(results.filter((result) => result.gate && !result.passed)).toEqual([]);
});

test("a case runs through the answer path and leaves a full trace", async () => {
  const [november] = CASES;
  if (!november) throw new Error("No case");
  const models = dryRunModels();
  const trace = await runCase(november, { models, mode: "team", config: "test" });
  expect(trace.answered).toBe(true);
  expect(trace.tools.map((c) => `${c.agent}:${c.tool}`)).toEqual([
    "sales:run_query",
    "orchestrator:ask_expert",
  ]);
  expect(trace.models.map((c) => c.agent)).toEqual([
    "orchestrator",
    "sales",
    "sales",
    "orchestrator",
  ]);
  expect(trace.models[0]?.toolCalls[0]?.name).toBe("ask_expert");
  expect(trace.costUsd).toBeGreaterThan(0);
  expect(isFinished(trace)).toBe(true);
  expect(isFinished({ ...trace, quota: "daily" })).toBe(false);
  const { markdown, failedGates } = await summarize("test", [trace]);
  expect(failedGates).toEqual([]);
  expect(markdown).toContain("| november-sales * | yes | pass | sales | 1/1 | 4 |");

  const single = await runCase(november, { models, mode: "single-agent", config: "test" });
  expect(single.models.map((c) => c.agent)).toEqual(["single_agent"]);
});
