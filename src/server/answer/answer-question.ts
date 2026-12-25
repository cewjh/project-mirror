import {
  createUIMessageStream,
  createUIMessageStreamResponse,
  type ModelMessage,
  type UIMessageStreamWriter,
} from "ai";
import { Hono } from "hono";
import {
  type AskMessage,
  type AskRequest,
  type Attempt,
  askRequestSchema,
} from "../../shared/ask.ts";
import type { Role } from "../access.ts";
import {
  type AgentModel,
  createFallbackModel,
  createModels,
  type Models,
} from "../agents/models.ts";
import { streamAnswer } from "../agents/orchestrator.ts";
import { createParts, type Run } from "../agents/run.ts";
import { createRunBudget } from "../agents/run-budget.ts";
import { createSingleAgent } from "../agents/single-agent.ts";
import type { RunLimits } from "../config.ts";
import { createLimiter, type Limiter, type Refusal } from "../limits.ts";
import type { AppEnv } from "../session.ts";
import { type ReadyQuestionId, readyQuestionsFor } from "./ready-questions.ts";
import { findRecorded, type Recording } from "./recorded.ts";
import { type Databases, writeRuleReport } from "./rule-report.ts";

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
  /** Called once everything, bookkeeping included, is done. */
  onDone?: () => void;
  recordings?: Record<string, unknown>;
  limits?: RunLimits;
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
      console.error("answer failed:", error instanceof Error ? error.message : error);
      return "Yanıt hazırlanırken bir hata oluştu.";
    },
    execute: async ({ writer }) => {
      try {
        writer.write({ type: "start" });
        const recording = ready && findRecorded(ready.id, role, options.recordings);
        if (recording && !request.rerun) {
          replay(writer, recording);
        } else {
          const outcome = await answerLive(role, request, ready, databases, writer, options);
          // A gone browser needs no fallback.
          if (outcome !== "answered" && outcome !== "aborted") {
            await answerWithoutModel(role, ready, recording, outcome, databases, writer);
          }
        }
        writer.write({ type: "finish" });
      } finally {
        options.onDone?.();
      }
    },
  });
}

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

/** The recorded answer for this role, else the rule-based report or an explanation. */
async function answerWithoutModel(
  role: Role,
  ready: Ready,
  recording: Recording | undefined,
  outcome: Exclude<Outcome, "answered" | "aborted">,
  databases: Databases,
  writer: Writer,
) {
  const limit = outcome === "failed" || outcome === "no_model" ? undefined : LIMITS_HIT[outcome];
  if (recording) {
    const note = limit ? `_${limit.why} Kayıtlı yanıt gösteriliyor._\n\n` : "";
    replay(writer, recording, note, "recorded-");
    return;
  }
  attempt(writer, { mode: "rules", model: null });
  if (ready) {
    if (limit) say(writer, "note", `_${limit.why} Kural tabanlı rapor gösteriliyor._\n\n`);
    say(writer, "answer", await writeRuleReport(ready.id, role, databases, writer));
  } else {
    const failed = outcome === "no_model" ? NO_MODEL : MODEL_FAILED;
    say(writer, "answer", limit ? `${limit.why} ${limit.next}` : failed);
  }
}

/** The live attempts: the team, then the fallback agent with a fresh conversation. */
async function answerLive(
  role: Role,
  request: AskRequest,
  ready: Ready,
  databases: Databases,
  writer: Writer,
  { models, fallback, limiter, signal, limits, observe, lead }: Options,
): Promise<Outcome> {
  if (!models && !fallback) return "no_model";
  const open = limiter ? await limiter.budgets() : { gemini: true, gemma: true };
  const candidates: { models: Models; lead: Options["lead"] }[] = [];
  if (models && open.gemini) candidates.push({ models, lead });
  if (fallback && open.gemma) {
    candidates.push({
      models: { orchestrator: fallback, expert: fallback },
      lead: (run) => createSingleAgent(run, fallback),
    });
  }
  if (candidates.length === 0) return "budget";

  const reservation = await limiter?.reserve();
  if (reservation && "refused" in reservation) return reservation.refused;

  const messages: ModelMessage[] = [
    ...request.history.flatMap(({ question, answer }): ModelMessage[] => [
      { role: "user", content: question },
      { role: "assistant", content: answer },
    ]),
    { role: "user", content: ready?.text ?? request.question },
  ];
  const experts = new Set<string>();
  const tools: Record<string, number> = {};
  const used = new Set<string>();
  const totals = { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, neurons: 0 };
  const failures: Record<string, number> = {};
  let durationMs = 0;
  let answeredBy: string | null = null;
  let failure = "no_answer";

  try {
    for (const [index, candidate] of candidates.entries()) {
      if (signal?.aborted) break;
      // Each attempt has its own limits, so a slow failure does not leave the next without tools.
      const budget = createRunBudget(limits, signal);
      const parts = createParts((part) => writer.write(part), index ? "fallback-" : "");
      const run: Run = { role, databases, models: candidate.models, budget, parts, observe };
      const model = candidate.models.orchestrator.id;
      const start = () => attempt(writer, { mode: "live", model });
      const text = {
        start: (id: string) => writer.write({ type: "text-start", id }),
        delta: (id: string, delta: string) => writer.write({ type: "text-delta", id, delta }),
        end: (id: string) => writer.write({ type: "text-end", id }),
        restart: () => {
          start();
          parts.replay();
        },
      };
      start();
      try {
        if (await streamAnswer(run, messages, text, candidate.lead)) answeredBy = model;
      } catch (error) {
        // The name only: a message can quote the question or the answer.
        failure = error instanceof Error ? error.name : "Error";
      } finally {
        parts.close();
        budget.close();
        for (const expert of parts.used.experts) experts.add(expert);
        for (const [name, count] of Object.entries(parts.used.tools)) {
          tools[name] = (tools[name] ?? 0) + count;
        }
        for (const name of budget.models) used.add(name);
        for (const key of Object.keys(totals) as (keyof typeof totals)[]) {
          totals[key] += budget.totals[key];
        }
        for (const [name, count] of Object.entries(budget.failures)) {
          failures[name] = (failures[name] ?? 0) + count;
        }
        durationMs += budget.elapsed();
      }
      if (answeredBy) break;
    }
  } finally {
    console.log(
      JSON.stringify({
        question: ready?.id ?? "free",
        experts: [...experts],
        tools,
        models: [...used],
        answeredBy,
        ...totals,
        failures,
        durationMs,
        result: answeredBy ? "answered" : signal?.aborted ? "disconnected" : failure,
      }),
    );
    await reservation?.release(totals);
  }
  if (answeredBy) return "answered";
  return signal?.aborted ? "aborted" : "failed";
}

export const askRoutes = new Hono<AppEnv>().post("/ask", async (c) => {
  const body = askRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid_request" }, 400);
  const env = c.env;
  const databases = {
    company: env.COMPANY_DB,
    // A getter, so the finance binding is not even read for a role without access.
    get finance() {
      return env.FINANCE_DB;
    },
  };
  const done = Promise.withResolvers<void>();

  const stream = answerQuestion(c.var.user.role, body.data, databases, {
    models: createModels(env),
    fallback: createFallbackModel(env),
    limiter: import.meta.env.DEV ? undefined : createLimiter(env.APP_DB, c.var.session.id),
    // Aborts when the browser disconnects, which stops the models.
    signal: c.req.raw.signal,
    onDone: done.resolve,
  });
  if (!stream) return c.json({ error: "not_found" }, 404);
  try {
    // Keeps the Worker running until the run is released, also after a disconnect.
    c.executionCtx.waitUntil(done.promise);
  } catch {
    // No execution context outside the Workers runtime.
  }
  return createUIMessageStreamResponse({ stream });
});
