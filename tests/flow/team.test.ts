import { APICallError } from "ai";
import { expect, test, vi } from "vitest";
import { TOOLS_OFF } from "../../src/server/agents/run-budget.ts";
import {
  MAX_RETRIES,
  RUN_LIMITS,
  STREAM_RETRIES,
  TOOL_CONCURRENCY,
} from "../../src/server/config.ts";
import app from "../../src/server/index.ts";
import { type CoordinatorRetry, type Step, visibleParts } from "../../src/shared/ask.ts";
import { isTextShown, readAnswer, type ScreenPart } from "../../src/web/lib/answer.ts";
import { APP_DB, sessionOf } from "../helpers/app.ts";
import {
  askExpert,
  expertOf,
  mockModels,
  query,
  resultsOf,
  type Script,
  systemOf,
  toolNames,
} from "../helpers/model.ts";
import { messageParts, textOf } from "../helpers/stream.ts";
import { attempts, ofType, run, shown } from "../helpers/team.ts";

vi.spyOn(console, "log").mockImplementation(() => {});

const SALES = "SELECT SUM(sales) AS sales FROM sales_monthly WHERE month = '2026-11'";
const FINAL = "Kasım satışı açıklandı.";
const LONG = "Uzun bir ara not. ".repeat(20);

/** An orchestrator that makes these calls once and then answers. */
const once =
  (calls: ReturnType<typeof askExpert>[], text = FINAL): Script =>
  (options) =>
    resultsOf(options).length === 0 ? { calls } : { text };

/** The last state of every step that failed. */
const failedSteps = (chunks: Awaited<ReturnType<typeof run>>) => {
  const steps = new Map(
    ofType(chunks, "data-step").map((c) => [c.id, c.data as unknown as Step] as const),
  );
  return [...steps.values()].filter((step) => step.status === "failed");
};

const salesExpert: Script = (options) => {
  const [result] = resultsOf(options);
  if (!result) return { calls: [query(SALES)] };
  return { text: `Satış: ${result.value.match(/\[\[(\d+)\]\]/)?.[1]}` };
};

test("a question runs the tool loop on real data and streams the answer", async () => {
  const models = mockModels((options) => {
    const [result] = resultsOf(options);
    if (!result) return { calls: [askExpert("sales")] };
    return { text: `Kasım sonucu: ${result.value.match(/Satış: \d+/)?.[0]}` };
  }, salesExpert);
  const history = [{ question: "Ekim nasıldı?", answer: "İyiydi." }];
  const chunks = await run("top_management", { history }, { models: models.settings });

  expect(chunks[1].data).toEqual({ mode: "live", model: "gemini-helium" });
  expect(attempts(chunks)).toEqual(["live"]);
  expect(textOf(chunks)).toBe("Kasım sonucu: Satış: 1198");
  expect(ofType(chunks, "data-step").map((c) => `${c.data?.status} ${c.id}`)).toEqual([
    "running step-1",
    "running step-2",
    "done step-2",
    "done step-1",
  ]);
  expect(ofType(chunks, "data-evidence")).toEqual([
    expect.objectContaining({
      data: expect.objectContaining({ agent: "sales", sql: SALES, rows: [[1198]] }),
    }),
  ]);
  const roles = models.orchestrator.doStreamCalls[0]?.prompt.map((message) => message.role);
  expect(roles).toEqual(["system", "user", "assistant", "user"]);
  // An expert starts with an empty context: only its instructions and the question it was asked.
  const expertRoles = models.expert.doGenerateCalls[0]?.prompt.map((message) => message.role);
  expect(expertRoles).toEqual(["system", "user"]);
});

test("a ready question is asked with the stored text", async () => {
  const models = mockModels(() => ({ text: FINAL }), salesExpert);
  const request = { questionId: "november-sales", question: "başka bir şey" };
  await run("finance", request, { models: models.settings });
  const prompt = JSON.stringify(models.orchestrator.doStreamCalls[0]?.prompt);
  expect(prompt).toContain("Kasım'da kaç satış oldu?");
  expect(prompt).not.toContain("başka bir şey");
});

test("experts asked in one step run at the same time", async () => {
  let active = 0;
  let peak = 0;
  let release = () => {};
  const allStarted = new Promise<void>((resolve) => {
    release = resolve;
  });
  const models = mockModels(once(["sales", "marketing", "operations"].map(askExpert)), async () => {
    peak = Math.max(peak, ++active);
    if (active === 3) release();
    // Serial experts would never reach three; the timer lets the test fail instead of hanging.
    await Promise.race([allStarted, new Promise((resolve) => setTimeout(resolve, 1000))]);
    active--;
    return { text: "Olgular: tamam" };
  });
  const chunks = await run("finance", {}, { models: models.settings });
  expect(peak).toBe(3);
  expect(textOf(chunks)).toBe(FINAL);
});

test("a failing expert does not stop the others", async () => {
  const models = mockModels(once([askExpert("marketing"), askExpert("sales")]), (options) => {
    if (expertOf(options) === "marketing") throw new Error("expert down");
    return { text: "Satış görüşü" };
  });
  const chunks = await run("finance", {}, { models: models.settings });
  const results = resultsOf(models.orchestrator.doStreamCalls[1] as never);
  expect(results[0]?.value).toContain("marketing expert could not answer");
  expect(results[1]?.value).toContain("Satış görüşü");
  const statuses = ofType(chunks, "data-step").map((c) => c.data?.status);
  expect(statuses.filter((status) => status === "failed")).toHaveLength(1);
  expect(statuses.filter((status) => status === "done")).toHaveLength(1);
  expect(textOf(chunks)).toBe(FINAL);
});

test("a SQL error goes back to the expert, which corrects it", async () => {
  const models = mockModels(once([askExpert("sales")]), (options) => {
    const results = resultsOf(options);
    if (results.length === 0) return { calls: [query("SELECT missing_column FROM sales_monthly")] };
    if (results.length === 1) return { calls: [query(SALES)] };
    return { text: "Düzeltildi" };
  });
  const chunks = await run("finance", {}, { models: models.settings });
  const second = models.expert.doGenerateCalls[1];
  expect(resultsOf(second as never)[0]?.value).toMatch(/no such column/);
  expect(ofType(chunks, "data-evidence")).toHaveLength(1);
  expect(failedSteps(chunks)).toEqual([
    expect.objectContaining({
      tool: "run_query",
      followUp: { purpose: "Sorgu çalıştırılıyor", status: "done" },
    }),
  ]);
});

test("a second failure keeps both queries waiting for the next one", async () => {
  const bad = query("SELECT missing_column FROM sales_monthly");
  const expert =
    (last: ReturnType<typeof query>[]): Script =>
    (options) => {
      const turn = resultsOf(options).length;
      const calls = turn < 2 ? [bad] : turn === 2 ? last : [];
      return calls.length ? { calls } : { text: "Görüş" };
    };
  const outcomes = async (last: ReturnType<typeof query>[]) => {
    const models = mockModels(once([askExpert("sales")]), expert(last)).settings;
    return failedSteps(await run("finance", {}, { models })).map((step) => step.followUp?.status);
  };
  expect(await outcomes([query(SALES)])).toEqual(["done", "done"]);
  expect(await outcomes([])).toEqual(["failed", undefined]);
});

test("parallel failures are each followed, by one new query or by one each", async () => {
  const bad = query("SELECT missing_column FROM sales_monthly");
  const good = (purpose: string): typeof bad => ["run_query", { sql: SALES, purpose }];
  const purposes = async (next: (typeof bad)[]) => {
    const expert: Script = (options) => {
      const count = resultsOf(options).length;
      if (count === 0) return { calls: [bad, bad] };
      return count === 2 ? { calls: next } : { text: "Görüş" };
    };
    const { settings: models } = mockModels(once([askExpert("sales")]), expert);
    return failedSteps(await run("finance", {}, { models })).map((step) => step.followUp);
  };
  expect(await purposes([good("ikisi")])).toEqual([
    { purpose: "ikisi", status: "done" },
    { purpose: "ikisi", status: "done" },
  ]);
  expect(await purposes([good("bir"), good("iki")])).toEqual([
    { purpose: "bir", status: "done" },
    { purpose: "iki", status: "done" },
  ]);
});

test("a failed query without a follow-up is no warning when the expert answered with other results", async () => {
  const bad = query("SELECT missing_column FROM sales_monthly");
  const outcome = async (turns: ReturnType<typeof query>[][], text = "Görüş") => {
    let turn = 0;
    const expert: Script = () => {
      const calls = turns[turn++];
      return calls ? { calls } : { text };
    };
    const { settings: models } = mockModels(once([askExpert("sales")]), expert);
    return failedSteps(await run("finance", {}, { models }))
      .filter((step) => step.tool === "run_query")
      .map((step) => step.continued);
  };
  // The corrected query came in the same step as the failed one.
  expect(await outcome([[bad, query(SALES)]])).toEqual([true]);
  // No other result, a retry that failed too, a later query that worked, and no answer.
  expect(await outcome([[bad]])).toEqual([undefined]);
  expect(await outcome([[bad, query(SALES)], [bad]])).toEqual([undefined, undefined]);
  expect(await outcome([[bad], [query(SALES)]])).toEqual([undefined]);
  expect(await outcome([[bad, query(SALES)]], "")).toEqual([undefined]);
});

test("queries of the same step are not a follow-up, even when they start after the failure", async () => {
  // More than TOOL_CONCURRENCY, so the last ones wait until the first one has failed.
  const calls = [
    query("SELECT missing_column FROM sales_monthly"),
    ...Array.from({ length: TOOL_CONCURRENCY + 2 }, () => query(SALES)),
  ];
  const models = mockModels(once([askExpert("sales")]), once(calls)).settings;
  const chunks = await run("finance", {}, { models });
  const [failed] = failedSteps(chunks);
  const states = ofType(chunks, "data-step").map((c) => `${c.data?.status} ${c.id}`);
  const failedAt = states.indexOf(`failed ${failed?.id}`);
  expect(states.slice(failedAt).some((state) => state.startsWith("running"))).toBe(true);
  expect(failed?.followUp).toBeUndefined();
});

/** Calls a tool for as long as it is offered one. */
const greedy: Script = (options) =>
  toolNames(options).length > 0
    ? { calls: [["read_document", { name: "strategy", purpose: "Okuyor" }]] }
    : { text: "Eldekilerle yanıt." };

test.each([
  ["call count", { softCalls: 2 }, 3],
  ["agent step", { softStep: 3 }, 3],
  ["run time", { softMs: 0 }, 1],
])("the soft limit by %s turns the tools off and still answers", async (_, limit, calls) => {
  const models = mockModels(greedy, salesExpert);
  const limits = { ...RUN_LIMITS, ...limit };
  const chunks = await run("finance", {}, { models: models.settings, limits });
  const last = models.orchestrator.doStreamCalls.at(-1) as never;
  expect(models.orchestrator.doStreamCalls).toHaveLength(calls);
  expect(toolNames(last)).toEqual([]);
  expect(systemOf(last)).toContain(TOOLS_OFF);
  expect(attempts(chunks)).toEqual(["live"]);
  expect(textOf(chunks)).toBe("Eldekilerle yanıt.");
});

test("the hard call limit stops the run", async () => {
  const models = mockModels(greedy, salesExpert);
  const limits = { ...RUN_LIMITS, hardCalls: 3 };
  const chunks = await run("finance", {}, { models: models.settings, limits });
  expect(models.orchestrator.doStreamCalls).toHaveLength(3);
  expect(attempts(chunks)).toEqual(["live", "rules"]);
  expect(textOf(shown(chunks))).toContain("yanıt üretemedi");
});

test("the hard time limit stops a model that does not answer", async () => {
  const models = mockModels(
    (options) =>
      new Promise((_, reject) => {
        options.abortSignal?.addEventListener("abort", () => reject(options.abortSignal?.reason));
      }),
    salesExpert,
  );
  const limits = { ...RUN_LIMITS, hardMs: 30 };
  const chunks = await run("finance", {}, { models: models.settings, limits });
  expect(attempts(chunks)).toEqual(["live", "rules"]);
});

test("a failure after partial text starts a new attempt with the rule report", async () => {
  const models = mockModels(() => ({ text: LONG, error: true }), salesExpert);
  const request = { questionId: "november-sales" };
  const chunks = await run("finance", request, { models: models.settings });
  expect(attempts(chunks)).toEqual(["live", "rules"]);
  expect(textOf(chunks)).toContain("Uzun bir ara not.");
  expect(textOf(shown(chunks))).toContain("Kural tabanlı rapor");
  expect(textOf(shown(chunks))).not.toContain("Uzun bir ara not.");
  const parts = JSON.stringify(visibleParts(await messageParts(chunks)));
  expect(parts).toContain("Kural tabanlı rapor");
  expect(parts).not.toContain("Uzun bir ara not.");
});

test("an empty answer is a failure", async () => {
  const models = mockModels(() => ({ text: "  " }), salesExpert);
  const chunks = await run("finance", {}, { models: models.settings });
  expect(attempts(chunks)).toEqual(["live", "rules"]);
});

test("a short remark before a tool call is never sent", async () => {
  const models = mockModels(
    (options) =>
      resultsOf(options).length === 0
        ? { text: "Bakıyorum.", calls: [askExpert("sales")] }
        : { text: FINAL },
    salesExpert,
  );
  const chunks = await run("finance", {}, { models: models.settings });
  expect(attempts(chunks)).toEqual(["live"]);
  expect(textOf(chunks)).toBe(FINAL);
});

test("the browser drops a long text before a tool call and keeps the steps", async () => {
  const models = mockModels(
    (options) =>
      resultsOf(options).length === 0
        ? { text: LONG, calls: [askExpert("sales")] }
        : { text: LONG.replaceAll("ara not", "sonuç") },
    salesExpert,
  );
  const chunks = await run("finance", {}, { models: models.settings });
  expect(attempts(chunks)).toEqual(["live"]);
  const parts = visibleParts(await messageParts(chunks));
  expect(parts.filter((part) => part.type === "text").map((part) => part.text)).toEqual([
    LONG.replaceAll("ara not", "sonuç"),
  ]);
  const steps = parts.filter((part) => part.type === "data-step");
  expect(steps.map((part) => part.data.status)).toEqual(["done", "done"]);
  expect(parts.filter((part) => part.type === "data-evidence")).toHaveLength(1);
});

const block = { type: "bar", title: "Satış", bars: [{ label: "Kasım", value: 1198 }] };
const draw = (value: object): ReturnType<typeof askExpert> => [
  "show_chart",
  { purpose: "Grafik çiziyor", block: value },
];

test("a valid chart is streamed", async () => {
  const models = mockModels(once([draw(block)]), salesExpert);
  const chunks = await run("finance", {}, { models: models.settings });
  expect(ofType(chunks, "data-chart").map((c) => c.data)).toEqual([block]);
  expect(textOf(chunks)).toBe(FINAL);
});

test("a note on hidden data is streamed, only for an area that is hidden from the role", async () => {
  const report = (area: string): ReturnType<typeof askExpert> => [
    "report_hidden_data",
    { area, unchecked: "kârlılık", purpose: "Eksik veriyi bildiriyor" },
  ];
  const notes = async (role: "finance" | "department_employee" | "top_management") => {
    const models = mockModels(
      once([report("finance"), report("management_meetings")]),
      salesExpert,
    );
    const chunks = await run(role, {}, { models: models.settings });
    expect(textOf(chunks)).toBe(FINAL);
    return ofType(chunks, "data-hidden").map((c) => c.data);
  };
  const finance = { area: "finance", unchecked: "kârlılık" };
  const meeting = { area: "management_meetings", unchecked: "kârlılık" };
  expect(await notes("department_employee")).toEqual([finance, meeting]);
  expect(await notes("finance")).toEqual([meeting]);
  expect(await notes("top_management")).toEqual([]);
});

test("an invalid chart returns an error to the agent and the answer continues", async () => {
  const models = mockModels(once([draw({ type: "pie", title: "x" })]), salesExpert);
  const chunks = await run("finance", {}, { models: models.settings });
  const [result] = resultsOf(models.orchestrator.doStreamCalls[1] as never);
  expect(result?.value).toContain("error");
  expect(ofType(chunks, "data-chart")).toEqual([]);
  expect(attempts(chunks)).toEqual(["live"]);
  expect(textOf(chunks)).toBe(FINAL);
});

test.each([["Kısa yanıt."], [LONG]])(
  "text written before the last chart is the answer when nothing follows (%#)",
  async (text) => {
    const models = mockModels(
      (options) => (resultsOf(options).length === 0 ? { text, calls: [draw(block)] } : {}),
      salesExpert,
    );
    const chunks = await run("finance", {}, { models: models.settings });
    expect(attempts(chunks)).toEqual(["live"]);
    expect(textOf(chunks)).toBe(text);
  },
);

test("the session offers free text only with a model key", async () => {
  const session = async (extra: object) => {
    const env = { APP_DB, ...extra };
    const cookie = await sessionOf("yonetim", env);
    const response = await app.request("/api/session", { headers: { cookie } }, env);
    return ((await response.json()) as { freeTextEnabled: boolean }).freeTextEnabled;
  };
  expect(await session({})).toBe(false);
  expect(await session({ GEMINI_API_KEY: "test-key" })).toBe(true);
});

/** Google at a busy time. The header only takes the waiting out of the test. */
const overloaded = () => {
  throw new APICallError({
    message: "high demand",
    url: "",
    requestBodyValues: {},
    statusCode: 503,
    responseHeaders: { "retry-after-ms": "0" },
  });
};

test("an agent never sees an overload that a retry solved", async () => {
  let expertCalls = 0;
  const models = mockModels(once([askExpert("sales")]), (options) =>
    ++expertCalls <= MAX_RETRIES ? overloaded() : salesExpert(options),
  );
  const chunks = await run("top_management", {}, { models: models.settings });
  expect(expertCalls).toBe(MAX_RETRIES + 2);
  expect(textOf(chunks)).toBe(FINAL);
  expect(failedSteps(chunks)).toEqual([]);
  expect(models.orchestrator.doStreamCalls).toHaveLength(2);
});

test("an expert without retries left reaches the orchestrator as one missing view", async () => {
  let seen = "";
  const models = mockModels((options) => {
    seen = resultsOf(options)[0]?.value ?? "";
    return seen ? { text: FINAL } : { calls: [askExpert("sales")] };
  }, overloaded);
  const chunks = await run("top_management", {}, { models: models.settings });
  expect(models.expert.doGenerateCalls).toHaveLength(MAX_RETRIES + 1);
  expect(seen).toContain("The sales expert could not answer. This view is missing.");
  expect(attempts(chunks)).toEqual(["live"]);
  expect(textOf(chunks)).toBe(FINAL);
});

test("an orchestrator without retries left gives way to the answer without a model", async () => {
  const models = mockModels(overloaded, overloaded);
  const request = { questionId: "leads-vs-sales" };
  const chunks = await run("top_management", request, { models: models.settings });
  expect(models.orchestrator.doStreamCalls).toHaveLength(MAX_RETRIES + 1);
  expect(attempts(chunks)).toEqual(["live", "rules"]);
});

test("an answer that breaks halfway is written again without asking the experts again", async () => {
  let answers = 0;
  const models = mockModels((options) => {
    if (resultsOf(options).length === 0) return { calls: [askExpert("sales")] };
    return ++answers === 1 ? { text: LONG, error: true } : { text: FINAL };
  }, salesExpert);
  const chunks = await run("top_management", {}, { models: models.settings });
  expect(attempts(chunks)).toEqual(["live"]);
  expect(models.orchestrator.doStreamCalls).toHaveLength(3);
  expect(models.expert.doGenerateCalls).toHaveLength(2);
  // The new call sees the finished step only, not the broken text.
  expect(JSON.stringify(models.orchestrator.doStreamCalls[2]?.prompt)).not.toContain(LONG.trim());
  const parts = JSON.stringify(visibleParts(await messageParts(chunks)));
  expect(parts).toContain(FINAL);
  expect(parts).not.toContain(LONG.trim());
});

test("a step that breaks after its tool calls runs them only once", async () => {
  let steps = 0;
  const models = mockModels((options) => {
    if (resultsOf(options).length > 0) return { text: FINAL };
    return { calls: [askExpert("sales")], error: ++steps === 1 };
  }, salesExpert);
  const chunks = await run("top_management", {}, { models: models.settings });
  expect(steps).toBe(2);
  expect(models.expert.doGenerateCalls).toHaveLength(2);
  expect(textOf(shown(chunks))).toBe(FINAL);
  expect(failedSteps(chunks)).toEqual([]);
});

test("an answer that always breaks halfway ends after the last retry", async () => {
  const models = mockModels(() => ({ text: LONG, error: true }), salesExpert);
  const chunks = await run("top_management", {}, { models: models.settings });
  expect(models.orchestrator.doStreamCalls).toHaveLength(STREAM_RETRIES + 1);
  expect(attempts(chunks)).toEqual(["live", "rules"]);
});

/** What the screen was told about retries, in order: on expert steps, then by the coordinator. */
const retriesOf = (chunks: Parameters<typeof ofType>[0]) => ({
  steps: ofType(chunks, "data-step")
    .map((chunk) => chunk.data as unknown as Step)
    .filter((step) => step.tool === "ask_expert"),
  coordinator: ofType(chunks, "data-retry").map(
    (chunk) => (chunk.data as unknown as CoordinatorRetry).retry,
  ),
});

test("an expert's retries stand on its own step and leave no trace", async () => {
  let salesCalls = 0;
  const models = mockModels(once([askExpert("sales"), askExpert("marketing")]), (options) => {
    if (expertOf(options) !== "sales") return { text: "Pazarlama özeti." };
    return ++salesCalls <= 2 ? overloaded() : { text: "Satış özeti." };
  });
  const { steps, coordinator } = retriesOf(
    await run("top_management", {}, { models: models.settings }),
  );
  const states = (purpose: string) =>
    steps.filter((s) => s.purpose === purpose).map((s) => [s.status, s.retry]);
  expect(states("sales soruluyor")).toEqual([
    ["running", undefined],
    ["running", { reason: "busy", attempt: 1 }],
    ["running", { reason: "busy", attempt: 2 }],
    ["running", undefined],
    ["done", undefined],
  ]);
  expect(states("marketing soruluyor")).toEqual([
    ["running", undefined],
    ["done", undefined],
  ]);
  expect(coordinator).toEqual([]);
});

test("an expert without retries left says why on its step", async () => {
  const models = mockModels(once([askExpert("sales")]), overloaded);
  const { steps } = retriesOf(await run("top_management", {}, { models: models.settings }));
  expect(steps.at(-1)).toMatchObject({ status: "failed", failure: "busy" });
  expect(steps.at(-1)).not.toHaveProperty("retry");
});

test("the coordinator reports its own retry and that it is over", async () => {
  let calls = 0;
  const answer = once([askExpert("sales")]);
  const models = mockModels(
    (options) => (++calls === 1 ? overloaded() : answer(options)),
    salesExpert,
  );
  const chunks = await run("top_management", {}, { models: models.settings });
  expect(retriesOf(chunks).coordinator).toEqual([{ reason: "busy", attempt: 1 }, null]);
  expect(textOf(chunks)).toBe(FINAL);
  // Reasons only: the error text can quote the question.
  expect(JSON.stringify(chunks)).not.toContain("high demand");
});

/** The text on the screen after each part of a running answer, as the browser builds it. */
async function screens(chunks: Awaited<ReturnType<typeof run>>) {
  const texts: string[] = [];
  for (let end = 1; end <= chunks.length; end++) {
    const view = readAnswer((await messageParts(chunks.slice(0, end))) as ScreenPart[]);
    texts.push(isTextShown(view) ? view.text : "");
  }
  return texts;
}

test.each<[string, object]>([
  ["a text", { text: FINAL }],
  ["a long text", { text: "Yeni ve uzun cevap. ".repeat(20) }],
  ["a tool call", { calls: [askExpert("sales")] }],
  ["nothing", { text: "" }],
])("a broken answer never comes back when the new try starts with %s", async (_, next) => {
  let answers = 0;
  const models = mockModels(() => {
    answers++;
    if (answers === 1) return { text: LONG, error: true };
    return answers === 2 ? next : { text: FINAL };
  }, salesExpert);
  const chunks = await run("top_management", {}, { models: models.settings });
  expect(retriesOf(chunks).coordinator).toEqual([{ reason: "interrupted" }, null]);
  const texts = await screens(chunks);
  const broke = chunks.findIndex((chunk) => chunk.type === "data-retry");
  expect(texts.slice(0, broke).some((text) => LONG.startsWith(text) && text)).toBe(true);
  expect(texts.slice(broke).filter((text) => text && LONG.startsWith(text))).toEqual([]);
});

test("a broken answer stays away when its new try fails as well", async () => {
  let answers = 0;
  const models = mockModels(() => {
    answers++;
    if (answers === 1) return { text: LONG, error: true };
    return answers === 2 ? overloaded() : { text: FINAL };
  }, salesExpert);
  const chunks = await run("top_management", {}, { models: models.settings });
  expect(retriesOf(chunks).coordinator).toEqual([
    { reason: "interrupted" },
    { reason: "busy", attempt: 1 },
    null,
  ]);
  const broke = chunks.findIndex((chunk) => chunk.type === "data-retry");
  const texts = (await screens(chunks)).slice(broke);
  expect(texts.filter((text) => text && LONG.startsWith(text))).toEqual([]);
  expect(texts.at(-1)).toBe(FINAL);
});

test("a complete answer stays on the screen while the call after its chart is tried again", async () => {
  const chart = { type: "bar", title: "Satış", bars: [{ label: "Kasım", value: 1 }] };
  let calls = 0;
  const models = mockModels(() => {
    calls++;
    if (calls === 1) {
      return { text: LONG, calls: [["show_chart", { block: chart, purpose: "Çiziyor" }]] };
    }
    return calls === 2 ? overloaded() : { text: "" };
  }, salesExpert);
  const chunks = await run("top_management", {}, { models: models.settings });
  const retry = chunks.findIndex((chunk) => chunk.type === "data-retry");
  expect(retriesOf(chunks).coordinator).toEqual([{ reason: "busy", attempt: 1 }, null]);
  expect((await screens(chunks)).slice(retry).every((text) => text === LONG)).toBe(true);
});

test("a stream that fails before its first output counts and names its reason like a call", async () => {
  const inStream = { type: "UNAVAILABLE", message: "SECRET", statusCode: 503, isRetryable: true };
  let calls = 0;
  const models = mockModels(() => {
    calls++;
    if (calls === 1 || calls === 3) return overloaded();
    return calls === 2 ? { error: inStream } : { text: FINAL };
  }, salesExpert);
  const chunks = await run("top_management", {}, { models: models.settings });
  expect(retriesOf(chunks).coordinator).toEqual([
    { reason: "busy", attempt: 1 },
    { reason: "busy", attempt: 2 },
    { reason: "busy", attempt: 3 },
    null,
  ]);
  expect(textOf(chunks)).toBe(FINAL);
  expect(JSON.stringify(chunks)).not.toContain("SECRET");
});

test("a short remark after a broken answer is held back like any other", async () => {
  const remark = "Önce satışa bakıyorum.";
  let calls = 0;
  const models = mockModels(() => {
    calls++;
    if (calls === 1) return { text: LONG, error: true };
    return calls === 2 ? { text: remark, calls: [askExpert("sales")] } : { text: FINAL };
  }, salesExpert);
  const chunks = await run("top_management", {}, { models: models.settings });
  expect(JSON.stringify(chunks)).not.toContain(remark.slice(0, 10));
  expect((await screens(chunks)).at(-1)).toBe(FINAL);
});

test("the same expert asked twice at once shows a retry only on the step it belongs to", async () => {
  const ask = (purpose: string): ReturnType<typeof askExpert> => [
    "ask_expert",
    { expert: "sales", question: purpose, purpose },
  ];
  let failed = false;
  const models = mockModels(once([ask("birinci"), ask("ikinci")]), (options) => {
    if (failed || !JSON.stringify(options.prompt).includes("ikinci")) return { text: "Özet." };
    failed = true;
    return overloaded();
  });
  const { steps } = retriesOf(await run("top_management", {}, { models: models.settings }));
  expect(steps.filter((step) => step.retry).map((step) => step.purpose)).toEqual(["ikinci"]);
  expect(steps.at(-1)?.status).toBe("done");
});

test("a retry followed by an error that is not tried again names no reason", async () => {
  let calls = 0;
  const models = mockModels(once([askExpert("sales")]), () => {
    if (++calls === 1) return overloaded();
    throw new APICallError({ message: "key", url: "", requestBodyValues: {}, statusCode: 401 });
  });
  const { steps } = retriesOf(await run("top_management", {}, { models: models.settings }));
  expect(steps.at(-1)?.status).toBe("failed");
  expect(steps.at(-1)).not.toHaveProperty("failure");
});
