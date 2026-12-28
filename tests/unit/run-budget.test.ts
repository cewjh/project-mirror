import { APICallError, asSchema, generateText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { expect, test } from "vitest";
import { costOf, createRunBudget, type OnRetry } from "../../src/server/agents/run-budget.ts";
import { MAX_RETRIES } from "../../src/server/config.ts";
import { createShowChartTool } from "../../src/server/tools/show-chart.ts";
import { chartSchema } from "../../src/shared/chart.ts";

test("the cost follows the price per million tokens", () => {
  expect(costOf("gemini-3.5-flash-lite", 1_000_000, 1_000_000)).toBeCloseTo(2.8);
  expect(costOf("gemini-helium", 2000, 1000)).toBeCloseTo(0.0105);
  expect(costOf("unknown", 1000, 1000)).toBe(0);
});

test("the budget counts retries and adds up tokens and cost", async () => {
  let tries = 0;
  const model = new MockLanguageModelV4({
    modelId: "gemini-helium",
    async doGenerate() {
      if (++tries === 1) {
        throw new APICallError({
          message: "busy",
          url: "test",
          requestBodyValues: {},
          statusCode: 503,
          responseHeaders: { "retry-after-ms": "0" },
          isRetryable: true,
        });
      }
      return {
        content: [{ type: "text", text: "ok" }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: 2000, noCache: 2000, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1000, text: 1000, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });
  const budget = createRunBudget();
  await generateText({ model: budget.wrap(model), prompt: "x", maxRetries: 1 });
  budget.close();
  expect(budget.totals).toMatchObject({ calls: 2, inputTokens: 2000, outputTokens: 1000 });
  expect(budget.totals.costUsd).toBeCloseTo(0.0105);
});

/** What is reported when every call fails with this error. */
async function reported(error: Partial<ConstructorParameters<typeof APICallError>[0]> | Error) {
  const events: Parameters<OnRetry>[0][] = [];
  const model = new MockLanguageModelV4({
    async doGenerate() {
      if (error instanceof Error) throw error;
      throw new APICallError({
        message: "SECRET",
        url: "test",
        requestBodyValues: {},
        responseHeaders: { "retry-after-ms": "0" },
        ...error,
      });
    },
  });
  const budget = createRunBudget();
  const wrapped = budget.wrap(model, (event) => events.push(event));
  await expect(
    generateText({ model: wrapped, prompt: "x", maxRetries: MAX_RETRIES }),
  ).rejects.toThrow();
  budget.close();
  return events;
}

test.each([
  ["busy", { statusCode: 503 }],
  ["quota", { statusCode: 429 }],
  ["server", { statusCode: 500 }],
  ["server", { statusCode: 504 }],
  ["connection", { isRetryable: true }],
  ["unknown", { statusCode: 408 }],
])("a retry is reported as %s for %o", async (reason, error) => {
  const events = await reported(error);
  const waiting = [1, 2, 3].map((attempt) => ({ waiting: { reason, attempt } }));
  // One report for each retry the SDK really makes, then the end. Google's text is never part of it.
  expect(events).toEqual([...waiting, { gaveUp: reason }]);
});

test.each([
  [{ statusCode: 400 }],
  [{ statusCode: 401 }],
  [{ statusCode: 403 }],
  [{ statusCode: 404 }],
  [new Error("no status")],
])("an error that is not tried again is no retry: %o", async (error) => {
  expect(await reported(error)).toEqual([]);
});

const title = "Başlık";
const valid = [
  { type: "line", title, x: ["Eki", "Kas"], series: [{ name: "a", values: [1, 2] }] },
  { type: "bar", title, bars: [{ label: "a", value: 1 }] },
  { type: "table", title, columns: ["a"], rows: [["1"]] },
  { type: "threshold", title, label: "a", value: 1, limit: 2, met: false },
  {
    type: "conflict",
    title,
    figures: [
      { source: "a", value: "1", counts: true },
      { source: "b", value: "2", counts: false },
    ],
    reason: "a",
  },
  {
    type: "chain",
    title,
    steps: [
      { text: "a", status: "known" },
      { text: "b", status: "suspected" },
    ],
  },
];

test.each(valid)("$type is a valid chart block", (block) => {
  expect(chartSchema.safeParse(block).success).toBe(true);
});

test("broken chart blocks are refused", () => {
  const [line, , table, , conflict] = valid;
  const series = { name: "a", values: [1, 2] };
  for (const block of [
    { ...line, series: [series, series, series, series] },
    { ...line, series: [{ name: "a", values: [1, 2, 3] }] },
    { ...table, rows: [["1", "2"]] },
    { ...conflict, figures: [] },
    { type: "pie", title },
  ]) {
    expect(chartSchema.safeParse(block).success).toBe(false);
  }
});

test("the chart schema uses only JSON schema that Gemini accepts", async () => {
  const schema = JSON.stringify(
    await asSchema(createShowChartTool(() => {}).inputSchema).jsonSchema,
  );
  expect(schema).not.toMatch(/"(const|oneOf|allOf|\$ref|prefixItems)"/);
  expect(schema).toContain('"anyOf"');
});
