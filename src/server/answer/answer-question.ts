import { createUIMessageStream, type ModelMessage, type UIMessageStreamWriter } from "ai";
import { Hono } from "hono";
import {
  type AskMessage,
  type AskRequest,
  type Attempt,
  askRequestSchema,
} from "../../shared/ask.ts";
import type { Role } from "../access.ts";
import type { Models } from "../agents/models.ts";
import { streamAnswer } from "../agents/orchestrator.ts";
import { createParts, type Run } from "../agents/run.ts";
import { createRunBudget } from "../agents/run-budget.ts";
import type { Tracing } from "../agents/tracing.ts";
import { runnerOf } from "../chat-routes.ts";
import { createChats } from "../chats.ts";
import type { RunLimits } from "../config.ts";
import type { Limiter, Refusal } from "../limits.ts";
import type { AppEnv } from "../session.ts";
import type { RunnerCall } from "./answer-runner.ts";
import { simulateBudgetAnswer } from "./budget-simulation.ts";
import { type ReadyQuestionId, readyQuestionsFor } from "./ready-questions.ts";
import { type Databases, writeRuleReport } from "./rule-report.ts";
import { addCounts, createRunSummary, type RunSummary } from "./run-summary.ts";

const MODEL_FAILED =
  "Yapay zekâ modeli şu anda yanıt üretemedi. Lütfen biraz sonra tekrar deneyin ya da hazır sorulardan birini seçin.";
const NO_MODEL =
  "Serbest soruları yanıtlayacak bir yapay zekâ modeli şu anda kullanılamıyor. Lütfen hazır sorulardan birini seçin.";

/** Why no model was asked, and what the user of a free question can do about it. */
const LIMITS_HIT: Record<Refusal | "budget", { why: string; next: string }> = {
  daily: {
    why: "Bugünkü kişisel soru sınırınıza ulaştınız.",
    next: "Hazır sorulardan birini seçebilir ya da yarın tekrar deneyebilirsiniz.",
  },
  busy: {
    why: "Şu anda aynı anda çok fazla soru yanıtlanıyor.",
    next: "Lütfen biraz sonra tekrar deneyin.",
  },
  budget: {
    why: "Bugünkü yapay zekâ bütçesi doldu.",
    next: "Hazır sorulardan birini seçebilir ya da yarın tekrar deneyebilirsiniz.",
  },
};

type Outcome = "answered" | "failed" | "no_model" | "aborted" | keyof typeof LIMITS_HIT;

export type Options = {
  /** The Gemini team. Null or missing without a model key. */
  models?: Models | null;
  /** Counts live runs. Missing in local development and in the evals. */
  limiter?: Limiter;
  /** Aborted when the user stops the question. */
  signal?: AbortSignal;
  /**
   * Turns on the simulation of the budget question, with a wait before each step, and the short
   * answers above the other rule reports. Only the app sets it: without it, as in the evals, the
   * rule report answers alone.
   */
  simulation?: { pauseMs: number };
  limits?: RunLimits;
  /** Joins the summary line with the trace. */
  runId?: string;
  /** Missing outside production. */
  tracing?: Tracing;
  /** Gets the whole message once the answer has ended, before the stream closes. */
  onEnd?: (parts: AskMessage["parts"]) => Promise<void>;
  /** For the evals only: see every tool call. */
  observe?: Run["observe"];
};

type Ready = { id: ReadyQuestionId; text: string } | undefined;
type Writer = UIMessageStreamWriter<AskMessage>;

/** Null when the question id does not exist for this role. */
export function answerQuestion(
  role: Role,
  request: AskRequest,
  databases: Databases,
  options: Options = {},
) {
  const ready = readyQuestionsFor(role).find((question) => question.id === request.questionId);
  if (request.questionId !== undefined && !ready) return null;

  const { onEnd } = options;
  let reported = false;
  return createUIMessageStream<AskMessage>({
    ...(onEnd && { onEnd: ({ responseMessage }) => onEnd(responseMessage.parts) }),
    onError: (error) => {
      // The name only: a database message can quote SQL. With `onEnd` the SDK reports it twice.
      if (!reported) console.error("answer failed:", nameOf(error));
      reported = true;
      return "Yanıt hazırlanırken bir hata oluştu.";
    },
    execute: async ({ writer: stream }) => {
      const run = createRunSummary({
        runId: options.runId ?? crypto.randomUUID(),
        role,
        question: ready?.id ?? "free",
      });
      const { summary } = run;
      const writer = run.watch(stream);
      try {
        writer.write({ type: "start" });
        const live = await answerLive(role, request, ready, databases, writer, options, summary);
        // A stopped question needs no fallback.
        if (live !== "answered" && live !== "aborted") {
          summary.path = await answerWithoutModel(role, ready, live, databases, writer, options);
        }
        if (!options.signal?.aborted) writer.write({ type: "data-finished", data: true });
        writer.write({ type: "finish" });
      } catch (error) {
        summary.reason ??= "failed";
        summary.error = nameOf(error);
        throw error;
      } finally {
        run.log();
        // Not awaited: the user has the answer already.
        void options.tracing?.send();
      }
    },
  });
}

/** The name only: a message can quote the question or the answer. */
const nameOf = (error: unknown) => (error instanceof Error ? error.name : "Error");

const attempt = (writer: Writer, data: Attempt) => writer.write({ type: "data-attempt", data });

function say(writer: Writer, id: string, text: string) {
  writer.write({ type: "text-start", id });
  writer.write({ type: "text-delta", id, delta: text });
  writer.write({ type: "text-end", id });
}

/**
 * The simulation (budget question only, when turned on), the rule-based report (with a short answer
 * above it, when turned on), or an explanation.
 */
async function answerWithoutModel(
  role: Role,
  ready: Ready,
  outcome: Exclude<Outcome, "answered" | "aborted">,
  databases: Databases,
  writer: Writer,
  { simulation, signal }: Options,
): Promise<RunSummary["path"]> {
  const limit = outcome === "failed" || outcome === "no_model" ? undefined : LIMITS_HIT[outcome];
  const note = (shown: string) => {
    if (limit) {
      writer.write({ type: "data-note", data: `_${limit.why} ${shown} gösteriliyor._` });
    }
  };
  if (simulation && ready?.id === "budget-30") {
    attempt(writer, { mode: "simulation", model: null });
    const text = await simulateBudgetAnswer(role, databases, writer, simulation.pauseMs, signal);
    if (text) {
      // Only now: the browser would keep an earlier note in front of a new attempt.
      note("Kural tabanlı simülasyon");
      say(writer, "answer", text);
      return "rules";
    }
  }
  attempt(writer, { mode: "rules", model: null });
  if (ready) {
    note("Kural tabanlı rapor");
    const withAnswer = simulation !== undefined;
    const report = await writeRuleReport(ready.id, role, databases, writer, withAnswer);
    say(writer, "answer", report);
    return "rules";
  }
  const failed = outcome === "no_model" ? NO_MODEL : MODEL_FAILED;
  say(writer, "answer", limit ? `${limit.why} ${limit.next}` : failed);
  return "explanation";
}

/** The live attempt: the Gemini team, if its budget and the limits allow one more question. */
async function answerLive(
  role: Role,
  request: AskRequest,
  ready: Ready,
  databases: Databases,
  writer: Writer,
  { models, limiter, signal, limits, observe, tracing }: Options,
  summary: RunSummary,
): Promise<Outcome> {
  const refuse = (reason: "no_model" | "budget" | Refusal) => {
    summary.reason = reason;
    return reason;
  };
  if (!models) return refuse("no_model");
  if (limiter && !(await limiter.budgetLeft())) return refuse("budget");
  const reservation = await limiter?.reserve();
  if (reservation && "refused" in reservation) return refuse(reservation.refused);

  const messages: ModelMessage[] = [
    ...request.history.flatMap(({ question, answer }): ModelMessage[] => [
      { role: "user", content: question },
      { role: "assistant", content: answer },
    ]),
    { role: "user", content: ready?.text ?? request.question },
  ];
  let answered = false;

  try {
    // The user may have stopped it while the limits were checked.
    if (!signal?.aborted) {
      const budget = createRunBudget(limits, signal);
      const parts = createParts((part) => writer.write(part));
      const run: Run = { role, databases, models, budget, parts, tracing, observe };
      const text = {
        start: (id: string) => writer.write({ type: "text-start", id }),
        delta: (id: string, delta: string) => writer.write({ type: "text-delta", id, delta }),
        end: (id: string) => writer.write({ type: "text-end", id }),
      };
      attempt(writer, { mode: "live", model: models.orchestrator.id });
      try {
        answered = await streamAnswer(run, messages, text);
        if (!answered) summary.error = "no_answer";
      } catch (error) {
        summary.error = nameOf(error);
      } finally {
        parts.close();
        budget.close();
        summary.experts = [...parts.used.experts];
        summary.models = [...budget.models];
        addCounts(summary.tools, parts.used.tools);
        addCounts(summary.failedTools, parts.used.failedTools);
        addCounts(summary.failures, budget.failures);
        Object.assign(summary, budget.totals);
      }
      if (answered) summary.path = "live";
    }
  } finally {
    await reservation?.release(summary);
  }
  if (answered) return "answered";
  summary.reason = signal?.aborted ? "stopped" : "failed";
  if (signal?.aborted) return "aborted";
  // Names and status codes only. Workers Issues collects this line.
  console.error("live answer failed:", summary.error, ...Object.keys(summary.failures));
  return "failed";
}

/** Checks the request, saves the question, and hands it to an object of its own. */
export const askRoutes = new Hono<AppEnv>().post("/ask", async (c) => {
  const body = askRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid_request" }, 400);
  const { chatId, turnId, questionId } = body.data;
  const { role } = c.var.user;
  const ready = readyQuestionsFor(role).find(({ id }) => id === questionId);
  if (questionId !== undefined && !ready) return c.json({ error: "not_found" }, 404);
  const question = ready?.text ?? body.data.question;

  const chats = createChats(c.env.APP_DB, {
    sessionId: c.var.session.id,
    userId: c.var.user.id,
    role,
  });
  const refused = await chats.start({ ...body.data, question });
  if (refused) return c.json({ error: refused }, refused === "not_found" ? 404 : 409);
  try {
    const call: RunnerCall = {
      role,
      sessionId: c.var.session.id,
      turnId,
      request: { question, questionId, history: await chats.history(chatId) },
    };
    // No abort signal: the answer is finished and saved even when the browser leaves.
    return await runnerOf(c.env, turnId).fetch("https://runner/", {
      method: "POST",
      body: JSON.stringify(call),
    });
  } catch (error) {
    // It never started, so it must not block the chat as a running question.
    await chats.fail(turnId);
    throw error;
  }
});
