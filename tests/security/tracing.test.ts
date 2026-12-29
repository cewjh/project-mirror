import { memoryExporter, type OTLPSink } from "agents/observability";
import { afterEach, expect, test, vi } from "vitest";
import { EXPERTS } from "../../src/server/access.ts";
import { createTracing } from "../../src/server/agents/tracing.ts";
import { APP_DB, askBody, post, sessionOf } from "../helpers/app.ts";
import { fakeGemini, GEMINI } from "../helpers/gemini.ts";
import { askExpert, mockModels, query, resultsOf } from "../helpers/model.ts";
import { chunksOf, textOf } from "../helpers/stream.ts";
import { databases, ofType, run } from "../helpers/team.ts";

const log = vi.spyOn(console, "log").mockImplementation(() => {});
afterEach(() => vi.unstubAllGlobals());

/** A run in which every place that holds content holds the word GIZLI. */
const team = () =>
  mockModels(
    (options) =>
      resultsOf(options).length
        ? { text: "GIZLI-YANIT" }
        : { calls: [askExpert("sales"), askExpert("finance")] },
    (options) => {
      const turn = resultsOf(options).length;
      if (turn === 0) return { calls: [query("SELECT 'GIZLI' AS GIZLI_VERI")] };
      if (turn === 1) return { calls: [query("SELECT GIZLI_KOLON FROM sales_monthly")] };
      return { text: "GIZLI-GORUS" };
    },
  ).settings;
const QUESTION = { question: "GIZLI-SORU", history: [{ question: "GIZLI", answer: "GIZLI" }] };

test("a run is one trace of nested agents that carries the run id and the content", async () => {
  const exporter = memoryExporter();
  const tracing = createTracing(exporter, "run-1", "top_management");
  const chunks = await run("top_management", QUESTION, { models: team(), tracing, runId: "run-1" });
  await vi.waitFor(() => expect(exporter.requests).toHaveLength(1));
  expect(textOf(chunks)).toBe("GIZLI-YANIT");
  expect(ofType(chunks, "data-evidence").length).toBeGreaterThan(0);

  const spans = exporter.spans();
  expect(new Set(spans.map((span) => span.traceId)).size).toBe(1);
  const agents = spans.filter((span) => span.name.startsWith("invoke_agent"));
  expect(agents.map((span) => span.name).sort()).toEqual([
    "invoke_agent finance",
    "invoke_agent orchestrator",
    "invoke_agent sales",
  ]);
  const byId = new Map(spans.map((span) => [span.spanId, span]));
  for (const span of agents.filter((agent) => agent.parentSpanId)) {
    expect(byId.get(span.parentSpanId as string)?.name).toBe("execute_tool ask_expert");
  }
  for (const span of agents) {
    expect(span.attributes).toMatchObject({
      "cloudflare.agents.runtime_context.runId": "run-1",
      "cloudflare.agents.runtime_context.role": "top_management",
    });
  }
  expect(spans.filter((span) => span.name === "execute_tool run_query")).toHaveLength(4);

  const recorded = JSON.stringify(spans);
  for (const content of [
    "GIZLI-SORU",
    "GIZLI-YANIT",
    "GIZLI-GORUS",
    "Kasım için sales durumu nedir?",
    "SELECT GIZLI_KOLON FROM sales_monthly",
    // The reason a query failed.
    "no such column: GIZLI_KOLON",
  ]) {
    expect(recorded).toContain(content);
  }
  // The instructions are in the repository and would only repeat.
  expect(recorded).not.toContain("You are");
});

test("a failed model call is traced with its message", async () => {
  const exporter = memoryExporter();
  const tracing = createTracing(exporter, "run-2", "finance");
  const models = mockModels(
    () => {
      throw new Error("GIZLI-HATA");
    },
    () => ({}),
  ).settings;
  await run("finance", QUESTION, { models, tracing });
  await vi.waitFor(() => expect(exporter.requests).toHaveLength(1));
  const names = exporter.spans().map((span) => span.name);
  expect(names).toContain("invoke_agent orchestrator");
  expect(JSON.stringify(exporter.spans())).toContain("GIZLI-HATA");
});

test("the trace of a question to all six experts leaves in one request", async () => {
  const exporter = memoryExporter();
  const sentWhileRunning: number[] = [];
  const models = mockModels(
    (options) =>
      resultsOf(options).length
        ? { text: "Yanıt" }
        : { calls: EXPERTS.map((name) => askExpert(name)) },
    (options) => {
      sentWhileRunning.push(exporter.requests.length);
      return resultsOf(options).length < 2
        ? { calls: [query("SELECT 1 AS one")] }
        : { text: "Görüş" };
    },
  ).settings;
  const tracing = createTracing(exporter, "run-6", "top_management");
  await run("top_management", QUESTION, { models, tracing });
  await vi.waitFor(() => expect(exporter.requests).toHaveLength(1));
  expect(Math.max(...sentWhileRunning)).toBe(0);
  const agents = exporter.spans().filter((span) => span.name.startsWith("invoke_agent"));
  expect(agents).toHaveLength(7);
  // More spans than Workers Free allows outside requests.
  expect(exporter.spans().length).toBeGreaterThan(35);
});

test("a very large trace is split, so that no request is over the limit", async () => {
  const exporter = memoryExporter();
  const models = mockModels(
    (options) =>
      resultsOf(options).length
        ? { text: "Yanıt" }
        : { calls: EXPERTS.map((name) => askExpert(name)) },
    (options) =>
      resultsOf(options).length
        ? { text: "Görüş" }
        : { calls: [query("SELECT printf('%0500000d', 1) AS wide")] },
  ).settings;
  const tracing = createTracing(exporter, "run-7", "top_management");
  await run("top_management", QUESTION, { models, tracing });
  // One orchestrator with two calls and six tools; six experts with two calls and one tool each.
  await vi.waitFor(() => expect(exporter.spans()).toHaveLength(33));
  expect(exporter.requests.length).toBeGreaterThan(1);
  for (const request of exporter.requests) {
    expect(JSON.stringify(request).length).toBeLessThan(4_000_000);
  }
});

test("a question over HTTP reaches the binding with the run id of its summary line", async () => {
  const OTLP = memoryExporter();
  fakeGemini(() => ({ text: "GIZLI-YANIT" }));
  const { company: COMPANY_DB, finance: FINANCE_DB } = databases;
  const env = { ...GEMINI, APP_DB, COMPANY_DB, FINANCE_DB, OTLP };
  const cookie = await sessionOf("finans", env);
  log.mockClear();
  const chunks = await chunksOf(
    await post("/api/ask", askBody({ question: "GIZLI-SORU" }), env, { cookie }),
  );
  expect(textOf(chunks)).toBe("GIZLI-YANIT");
  const line = JSON.parse(log.mock.calls[0]?.[0]);
  expect(line).toMatchObject({ role: "finance", path: "live", reason: null });
  await vi.waitFor(() => expect(OTLP.requests).toHaveLength(1));
  expect(OTLP.spans()).toHaveLength(2);
  const agent = OTLP.spans().find((span) => span.name === "invoke_agent orchestrator");
  expect(agent?.attributes["cloudflare.agents.runtime_context.runId"]).toBe(line.runId);
  expect(JSON.stringify(OTLP.spans())).toContain("GIZLI-YANIT");
  // The log line stays free of content.
  expect(log.mock.calls[0]?.[0]).not.toContain("GIZLI");
});

test.each<[string, OTLPSink]>([
  ["throws", { ingest: () => Promise.reject(new Error("GIZLI")) }],
  ["refuses", { ingest: async () => new Response("GIZLI", { status: 500 }) }],
  ["never replies", { ingest: () => new Promise<Response>(() => {}) }],
])("an exporter that %s changes neither the answer nor the summary", async (_, exporter) => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  log.mockClear();
  const tracing = createTracing(exporter, "run-3", "top_management");
  const chunks = await run("top_management", QUESTION, { models: team(), tracing });
  expect(textOf(chunks)).toBe("GIZLI-YANIT");
  expect(chunks.at(-1)?.type).toBe("finish");
  expect(JSON.parse(log.mock.calls[0]?.[0])).toMatchObject({ path: "live", error: null });
  expect(JSON.stringify(warn.mock.calls)).not.toContain("GIZLI");
  warn.mockRestore();
});
