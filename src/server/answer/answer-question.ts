import { createUIMessageStream, type ModelMessage, type UIMessageStreamWriter } from "ai";
import { Hono } from "hono";
import {
  type AskMessage,
  type AskRequest,
  type Attempt,
  askRequestSchema,
} from "../../shared/ask.ts";
import type { Role } from "../access.ts";
import type { AgentModel, Models } from "../agents/models.ts";
import { streamAnswer } from "../agents/orchestrator.ts";
import { createParts, type Run } from "../agents/run.ts";
import { createRunBudget } from "../agents/run-budget.ts";
import { createSingleAgent } from "../agents/single-agent.ts";
import type { Tracing } from "../agents/tracing.ts";
import type { RunLimits } from "../config.ts";
import type { Limiter, Refusal } from "../limits.ts";
import type { AppEnv } from "../session.ts";
import type { RunnerCall } from "./answer-runner.ts";
import { simulateBudgetAnswer } from "./budget-simulation.ts";
import { type ReadyQuestionId, readyQuestionsFor } from "./ready-questions.ts";
import { findRecorded, type Recording } from "./recorded.ts";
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
  /** The single agent that answers when the team cannot. */
  fallback?: AgentModel | null;
  /** Counts live runs. Missing in local development and in the evals. */
  limiter?: Limiter;
  /** Aborted when the browser is gone. */
  signal?: AbortSignal;
  /**
   * Turns on the simulation of the budget question, with a wait before each step, and the short
   * answers above the other rule reports. Only the app sets it: without it, as in the evals, the
   * rule report answers alone.
   */
  simulation?: { pauseMs: number };
  recordings?: Record<string, unknown>;
  limits?: RunLimits;
  /** Joins the summary line with the trace. */
  runId?: string;
  /** Missing outside production. */
  tracing?: Tracing;
  /** For the evals only: see every tool call, or let another agent lead the answer. */
  observe?: Run["observe"];
  lead?: Parameters<typeof streamAnswer>[3];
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

  return createUIMessageStream<AskMessage>({
    onError: (error) => {
      // The name only: a database message can quote SQL.
      console.error("answer failed:", nameOf(error));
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
        const recording = ready && findRecorded(ready.id, role, options.recordings);
        if (recording && !request.rerun) {
          replay(writer, recording);
          summary.path = "recorded";
        } else {
          const live = await answerLive(role, request, ready, databases, writer, options, summary);
          // A gone browser needs no fallback.
          if (live !== "answered" && live !== "aborted") {
            summary.path = await answerWithoutModel(
              role,
              ready,
              recording,
              live,
              databases,
              writer,
              options,
            );
          }
        }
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

/** `prefix` keeps the ids of the recording apart from those of a failed live attempt. */
function replay(writer: Writer, recording: Recording, note = "", prefix = "") {
  const { model, recordedAt } = recording;
  attempt(writer, { mode: "recorded", model, recordedAt });
  for (const step of recording.steps) {
    const id = prefix + step.id;
    writer.write({ type: "data-step", id, data: { ...step, id } });
  }
  for (const evidence of recording.evidence) {
    const id = prefix + evidence.id;
    writer.write({ type: "data-evidence", id, data: { ...evidence, id } });
  }
  if (note) say(writer, "note", note);
  say(writer, "answer", recording.text);
}

/**
 * The recorded answer for this role, else the simulation (budget question only, when turned on), the
 * rule-based report (with a short answer above it, when turned on), or an explanation.
 */
async function answerWithoutModel(
  role: Role,
  ready: Ready,
  recording: Recording | undefined,
  outcome: Exclude<Outcome, "answered" | "aborted">,
  databases: Databases,
  writer: Writer,
  { simulation, signal }: Options,
): Promise<RunSummary["path"]> {
  const limit = outcome === "failed" || outcome === "no_model" ? undefined : LIMITS_HIT[outcome];
  if (recording) {
    const note = limit ? `_${limit.why} Kayıtlı yanıt gösteriliyor._\n\n` : "";
    replay(writer, recording, note, "recorded-");
    return "recorded";
  }
  const note = (shown: string) => {
    if (limit) say(writer, "note", `_${limit.why} ${shown} gösteriliyor._\n\n`);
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

/** The live attempts: the team, then the fallback agent with a fresh conversation. */
async function answerLive(
  role: Role,
  request: AskRequest,
  ready: Ready,
  databases: Databases,
  writer: Writer,
  { models, fallback, limiter, signal, limits, observe, tracing, lead }: Options,
  summary: RunSummary,
): Promise<Outcome> {
  if (!models) summary.reason = "no_model";
  if (!models && !fallback) return "no_model";
  const open = limiter ? await limiter.budgets() : { gemini: true, gemma: true };
  if (models && !open.gemini) summary.reason = "budget";
  const candidates: { path: "live" | "fallback"; models: Models; lead: Options["lead"] }[] = [];
  if (models && open.gemini) candidates.push({ path: "live", models, lead });
  if (fallback && open.gemma) {
    candidates.push({
      path: "fallback",
      models: { orchestrator: fallback, expert: fallback },
      lead: (run) => createSingleAgent(run, fallback),
    });
  }
  if (candidates.length === 0) return "budget";

  const reservation = await limiter?.reserve();
  if (reservation && "refused" in reservation) {
    summary.reason = reservation.refused;
    return reservation.refused;
  }

  const messages: ModelMessage[] = [
    ...request.history.flatMap(({ question, answer }): ModelMessage[] => [
      { role: "user", content: question },
      { role: "assistant", content: answer },
    ]),
    { role: "user", content: ready?.text ?? request.question },
  ];
  let answered = false;

  try {
    for (const [index, candidate] of candidates.entries()) {
      if (signal?.aborted) break;
      // Each attempt has its own limits, so a slow failure does not leave the next without tools.
      const budget = createRunBudget(limits, signal);
      const parts = createParts((part) => writer.write(part), index ? "fallback-" : "");
      const run: Run = {
        role,
        databases,
        models: candidate.models,
        budget,
        parts,
        tracing,
        observe,
      };
      const text = {
        start: (id: string) => writer.write({ type: "text-start", id }),
        delta: (id: string, delta: string) => writer.write({ type: "text-delta", id, delta }),
        end: (id: string) => writer.write({ type: "text-end", id }),
      };
      attempt(writer, { mode: "live", model: candidate.models.orchestrator.id });
      try {
        answered = await streamAnswer(run, messages, text, candidate.lead);
        if (!answered) summary.error = "no_answer";
      } catch (error) {
        summary.error = nameOf(error);
      } finally {
        parts.close();
        budget.close();
        summary.experts = [...new Set([...summary.experts, ...parts.used.experts])];
        summary.models = [...new Set([...summary.models, ...budget.models])];
        addCounts(summary.tools, parts.used.tools);
        addCounts(summary.failedTools, parts.used.failedTools);
        addCounts(summary.failures, budget.failures);
        for (const key of Object.keys(budget.totals) as (keyof typeof budget.totals)[]) {
          summary[key] += budget.totals[key];
        }
      }
      if (answered) {
        summary.path = candidate.path;
        break;
      }
      summary.reason ??= "failed";
    }
  } finally {
    await reservation?.release(summary);
  }
  if (answered) return "answered";
  if (!signal?.aborted) return "failed";
  summary.reason = "disconnected";
  return "aborted";
}

/** Checks the request and hands it, with the role of the session, to an object of its own. */
export const askRoutes = new Hono<AppEnv>().post("/ask", async (c) => {
  const body = askRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid_request" }, 400);
  const call: RunnerCall = {
    role: c.var.user.role,
    sessionId: c.var.session.id,
    request: body.data,
  };
  const runner = c.env.ANSWER_RUNNER.get(c.env.ANSWER_RUNNER.newUniqueId());
  return runner.fetch("https://runner/", {
    method: "POST",
    body: JSON.stringify(call),
    // Aborts when the browser disconnects, which stops the models.
    signal: c.req.raw.signal,
  });
});
