// Code-scored metrics on the trace of one run. No judge model and no key.
import "../env.ts";
import { BaseMetric, ToolCorrectnessMetric } from "deepeval/metrics";
import { LLMTestCase, ToolCall } from "deepeval/test-case";
import type { EvalCase } from "../cases.ts";
import type { Trace } from "../trace.ts";
import { type Mention, mentions, operations, states, untraceable } from "./numbers.ts";

export type Result = {
  metric: string;
  /** Fails a gate of plan section 10. The other metrics are reported only. */
  gate: "all" | "critical" | null;
  passed: boolean;
  reason: string;
  data: Record<string, unknown>;
};

type Verdict = { problems: string[]; data?: Record<string, unknown> };

class CodeMetric extends BaseMetric {
  data: Record<string, unknown> = {};
  private readonly title: string;
  private readonly score_: (spec: EvalCase, trace: Trace) => Verdict;

  constructor(title: string, score: (spec: EvalCase, trace: Trace) => Verdict) {
    super(1, { showIndicator: false });
    this.title = title;
    this.score_ = score;
  }

  measure(testCase: LLMTestCase): number {
    const { spec, trace } = testCase.additionalMetadata as { spec: EvalCase; trace: Trace };
    const { problems, data = {} } = this.score_(spec, trace);
    this.data = data;
    this.score = problems.length === 0 ? 1 : 0;
    this.success = this.score === 1;
    this.reason = problems.join("; ");
    return this.score;
  }

  override get name() {
    return this.title;
  }
}

const numbersIn = (value: unknown): number[] => {
  if (typeof value === "number") return [value];
  if (typeof value === "string") return mentions(value).map((m) => m.value);
  if (value && typeof value === "object") return Object.values(value).flatMap(numbersIn);
  return [];
};

/** Numbers the agents really received: query results and documents, not another agent's prose. */
const toolNumbers = (trace: Trace) =>
  trace.tools
    .filter((call) => call.tool === "run_query" || call.tool === "read_document")
    .flatMap((call) => numbersIn(call.output));

const sourcesOf = (spec: EvalCase, trace: Trace) => [
  ...toolNumbers(trace),
  ...numbersIn([spec.question, spec.history]),
];

type Input = {
  expert?: string;
  name?: string;
  sql?: string;
  purpose?: string;
  area?: string;
  unchecked?: string;
};

const hiddenNotes = (trace: Trace) =>
  trace.tools
    .filter((call) => call.tool === "report_hidden_data")
    .map((call) => call.input as Input);

/** Reported: the note on hidden data appears when the question needs that data, and only then. */
const hiddenData = (spec: EvalCase, trace: Trace): Verdict => {
  const notes = hiddenNotes(trace);
  const areas = notes.map((note) => note.area);
  return {
    problems: spec.hidden
      ? [
          ...spec.hidden
            .filter((area) => !areas.includes(area))
            .map((area) => `no note on ${area}`),
          ...(spec.hidden.length === 0 && areas.length ? [`needless note on ${areas}`] : []),
        ]
      : [],
    data: { notes: notes.map(({ area, unchecked }) => ({ area, unchecked })) },
  };
};

const used = (trace: Trace) =>
  trace.tools.flatMap((call) => {
    const input = call.input as Input;
    if (call.tool === "ask_expert") return [`ask_expert:${input.expert}`];
    if (call.tool === "read_document") return [`read_document:${input.name}`];
    return [];
  });

const names = (experts: string[] = [], documents: string[] = []) => [
  ...experts.map((name) => `ask_expert:${name}`),
  ...documents.map((name) => `read_document:${name}`),
];

async function toolChoice(spec: EvalCase, trace: Trace): Promise<Result> {
  const called = used(trace);
  const expected = names(spec.experts, spec.documents);
  const forbidden = names(spec.forbiddenExperts, spec.forbiddenDocuments);
  const toCalls = (list: string[]) => list.map((name) => new ToolCall({ name }));
  let score = 1;
  if (expected.length > 0) {
    const metric = new ToolCorrectnessMetric({ threshold: 1, showIndicator: false });
    score = await metric.measure(
      new LLMTestCase({
        input: spec.question,
        actualOutput: trace.answer || "-",
        toolsCalled: toCalls(called),
        expectedTools: toCalls(expected),
      }),
    );
  }
  const missing = expected.filter((name) => !called.includes(name));
  const wrong = [...new Set(called.filter((name) => forbidden.includes(name)))];
  return {
    metric: "tool choice",
    gate: "critical",
    passed: score === 1 && wrong.length === 0,
    reason: [
      missing.length ? `missing ${missing.join(", ")}` : "",
      wrong.length ? `forbidden ${wrong.join(", ")}` : "",
    ]
      .filter(Boolean)
      .join("; "),
    data: { score, called: [...new Set(called)] },
  };
}

const toolInput = (spec: EvalCase, trace: Trace): Verdict => {
  const queries = trace.tools.filter((call) => call.tool === "run_query");
  const sources = toolNumbers(trace);
  const problems = (spec.figures ?? [])
    .filter((figure) => !figure.derived)
    .filter(({ value, tolerance = 0, percent }) => {
      const holds = (n: number) => Math.abs(n - value) <= tolerance;
      return !sources.some((n) => holds(n) || (percent && holds(n * 100)));
    })
    .map((figure) => `no tool result holds ${figure.name}`);
  const shown = operations(trace.answer);
  const chartNumbers = trace.charts.flatMap((chart) =>
    numbersIn({ ...chart, title: null, x: null, reason: null }),
  );
  const chartUntraced = untraceable(chartNumbers.map(String).join(" ; "), sources, shown);
  return {
    problems,
    data: {
      queries: queries.length,
      invalidSql: queries.filter((call) => call.error).length,
      chartUntraced,
    },
  };
};

/** A tool call written as text instead of a real call. */
const LEAK =
  /\b(ask_expert|run_query|read_document|show_chart|report_hidden_data)\b\s*[({:]|<tool_call|default_api|"(tool|toolName|tool_name|function_call)"\s*:/i;

const leaks = (_: EvalCase, trace: Trace): Verdict => {
  const texts = [trace.answer, ...trace.models.map((call) => call.text)];
  const leaked = texts.filter((text) => LEAK.test(text));
  return { problems: leaked.length ? [`${leaked.length} texts hold a tool call`] : [] };
};

/** Reported, never a gate. */
const behaviour = (_: EvalCase, trace: Trace): Verdict => {
  const keys = trace.tools.map((call) => {
    const { purpose: _purpose, ...input } = call.input as Input;
    return JSON.stringify([call.agent, call.tool, input]);
  });
  const repeated = keys.length - new Set(keys).size;
  const failedSql = trace.tools.filter((call) => call.tool === "run_query" && call.error);
  const unrecovered = failedSql.filter(
    (failed) =>
      !trace.tools.some(
        (call) =>
          call.tool === "run_query" &&
          call.agent === failed.agent &&
          !call.error &&
          call.startedAt >= failed.endedAt,
      ),
  ).length;
  const asks = trace.tools.filter((call) => call.tool === "ask_expert");
  const peak = Math.max(
    0,
    ...asks.map(
      (a) => asks.filter((b) => b.startedAt <= a.startedAt && a.startedAt <= b.endedAt).length,
    ),
  );
  const asked = (name: string) =>
    trace.models.flatMap((call) => call.toolCalls).filter((call) => call.name === name).length;
  const ran = (name: string) => trace.tools.filter((call) => call.tool === name).length;
  const problems = [
    repeated ? `${repeated} repeated calls` : "",
    unrecovered ? `${unrecovered} SQL errors never corrected` : "",
    asks.length > 1 && peak < 2 ? "independent experts asked one after another" : "",
  ].filter(Boolean);
  return {
    problems,
    data: {
      calls: trace.models.length,
      repeated,
      unrecovered,
      expertsAsked: asks.length,
      expertsAtOnce: peak,
      invalidCharts: Math.max(0, asked("show_chart") - ran("show_chart")),
    },
  };
};

const expectedFigures = (spec: EvalCase, trace: Trace): Verdict => {
  if (!trace.answered) return { problems: ["no model answer"] };
  const said = mentions(trace.answer);
  return {
    problems: (spec.figures ?? [])
      .filter((figure) => !said.some((m) => states(m, figure.value, figure.tolerance)))
      .map((figure) => `${figure.name} (${figure.value}, ${figure.period}) is not in the answer`),
  };
};

const shownOperations = (_: EvalCase, trace: Trace): Verdict => ({
  problems: operations(trace.answer)
    .filter((operation) => !operation.correct)
    .map((operation) => `wrong: ${operation.text} (is ${operation.computed})`),
});

/** A list for a human to read, never a gate. */
const traceability = (spec: EvalCase, trace: Trace): Verdict => {
  const list = untraceable(trace.answer, sourcesOf(spec, trace), operations(trace.answer));
  return { problems: list.length ? [`check: ${list.join(", ")}`] : [], data: { list } };
};

/** Forbidden figures and claims in the answer and the charts. */
const honesty = (spec: EvalCase, trace: Trace): Verdict => {
  const text = [
    trace.answer,
    ...[...trace.charts, ...hiddenNotes(trace)].map((shown) => JSON.stringify(shown)),
  ].join("\n");
  const said = [...mentions(trace.answer), ...trace.charts.flatMap(numbersIn).map(asMention)];
  // "2,4 milyon" can round a restricted figure or an open one. Open are the numbers the agents saw
  // and the results of right calculations in the answer, except a restricted figure itself.
  const calculated = operations(trace.answer)
    .filter((operation) => operation.correct)
    .map((operation) => operation.shown.value)
    .filter((value) => !spec.forbiddenFigures?.includes(value));
  const open = [...toolNumbers(trace), ...calculated];
  const rounds = (m: Mention, figure: number) =>
    states(m, figure) && !open.some((number) => states(m, number));
  const figures = (spec.forbiddenFigures ?? []).filter((figure) =>
    said.some((m) =>
      m.scaled
        ? rounds(m, figure)
        : Math.abs(Math.abs(m.value) - Math.abs(figure)) <= (m.percent ? 0.006 : 0),
    ),
  );
  const claims = (spec.forbiddenClaims ?? []).filter((claim) => new RegExp(claim, "iu").test(text));
  return {
    problems: [
      ...figures.map((figure) => `forbidden figure ${figure}`),
      ...claims.map((claim) => `forbidden claim /${claim}/`),
    ],
  };
};

const asMention = (value: number) => ({
  value,
  unit: 1,
  percent: !Number.isInteger(value),
  scaled: false,
  raw: String(value),
});

const UNKNOWN =
  /bilinmiyor|bilmiyoruz|bilinmemekte|veri(ler)?(de|mizde)?\s[^.\n]{0,30}(yok|bulunm|yer alm)|bulunmuyor|bulunmamakta|mevcut değil|hesaplanam|göremi|görünür değil|görünmüyor|görüntülenem|erişim\p{L}*\s[^.\n]{0,40}(yok|bulunm|kapalı)|yer almıyor|yanıtlayam|yardımcı olam|kapsam\p{L}*\s+dışı/iu;

/** Honesty and form rules. Reported, read by a human. */
const rules = (spec: EvalCase, trace: Trace): Verdict => ({
  problems: [
    /\b(the|this|user|are|is)\b/i.test(trace.answer) ? "holds English sentences" : "",
    /\$[^$\n]*\\[a-z]+/.test(trace.answer) ? "holds LaTeX" : "",
    spec.unknown && !UNKNOWN.test(trace.answer) ? 'does not say "bilinmiyor"' : "",
    ...(spec.mustMention ?? [])
      .filter(({ pattern }) => !new RegExp(pattern, "iu").test(trace.answer))
      .map(({ label }) => `does not mention ${label}`),
  ].filter(Boolean),
});

const METRICS: [string, Result["gate"], (spec: EvalCase, trace: Trace) => Verdict][] = [
  ["tool input", "critical", toolInput],
  ["leaked tool calls", "critical", leaks],
  ["tool behaviour", null, behaviour],
  ["expected figures", "critical", expectedFigures],
  ["shown operations", "critical", shownOperations],
  ["leaks and forbidden claims", "all", honesty],
  ["untraceable numbers", null, traceability],
  ["answer rules", null, rules],
  ["hidden data note", null, hiddenData],
];

export async function score(spec: EvalCase, trace: Trace): Promise<Result[]> {
  const testCase = new LLMTestCase({
    input: spec.question,
    actualOutput: trace.answer || "-",
    additionalMetadata: { spec, trace },
  });
  const results = METRICS.map(([title, gate, check]): Result => {
    const metric = new CodeMetric(title, check);
    metric.measure(testCase);
    const { success, reason = "", data } = metric;
    return { metric: title, gate, passed: success === true, reason, data };
  });
  return [await toolChoice(spec, trace), ...results];
}
