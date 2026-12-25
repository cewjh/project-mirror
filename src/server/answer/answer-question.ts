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
import { createModels, type Models } from "../agents/models.ts";
import { streamAnswer } from "../agents/orchestrator.ts";
import { createParts, type Run } from "../agents/run.ts";
import { createRunBudget } from "../agents/run-budget.ts";
import type { RunLimits } from "../config.ts";
import type { AppEnv } from "../session.ts";
import { readyQuestionsFor } from "./ready-questions.ts";
import { findRecorded } from "./recorded.ts";
import { type Databases, writeRuleReport } from "./rule-report.ts";

const MODEL_FAILED =
  "Yapay zekâ modeli şu anda yanıt üretemedi. Lütfen biraz sonra tekrar deneyin ya da hazır sorulardan birini seçin.";
const NO_MODEL =
  "Serbest soruları yanıtlayacak bir yapay zekâ modeli şu anda kullanılamıyor. Lütfen hazır sorulardan birini seçin.";

export type Options = {
  /** Null or missing without a model key. */
  models?: Models | null;
  recordings?: Record<string, unknown>;
  limits?: RunLimits;
  /** For the evals only: see every tool call, or let another agent lead the answer. */
  observe?: Run["observe"];
  lead?: Parameters<typeof streamAnswer>[3];
};

/** Null when the question id does not exist for this role. */
export function answerQuestion(
  role: Role,
  request: AskRequest,
  databases: Databases,
  { models = null, recordings, limits, observe, lead }: Options = {},
) {
  const ready = readyQuestionsFor(role).find((question) => question.id === request.questionId);
  if (request.questionId !== undefined && !ready) return null;

  return createUIMessageStream<AskMessage>({
    onError: (error) => {
      console.error("answer failed:", error instanceof Error ? error.message : error);
      return "Yanıt hazırlanırken bir hata oluştu.";
    },
    execute: async ({ writer }) => {
      const attempt = (data: Attempt) => writer.write({ type: "data-attempt", data });
      const say = (text: string) => {
        writer.write({ type: "text-start", id: "answer" });
        writer.write({ type: "text-delta", id: "answer", delta: text });
        writer.write({ type: "text-end", id: "answer" });
      };
      writer.write({ type: "start" });

      const recording = ready && !request.rerun && findRecorded(ready.id, role, recordings);
      if (recording) {
        const { model, recordedAt } = recording;
        attempt({ mode: "recorded", model, recordedAt });
        for (const step of recording.steps) {
          writer.write({ type: "data-step", id: step.id, data: step });
        }
        for (const evidence of recording.evidence) {
          writer.write({ type: "data-evidence", id: evidence.id, data: evidence });
        }
        say(recording.text);
      } else if (
        !models ||
        // A ready question is asked with the stored text, not the text of the request.
        !(await runTeam(role, request, ready, databases, models, writer, { limits, observe, lead }))
      ) {
        attempt({ mode: "rules", model: null });
        const unanswered = models ? MODEL_FAILED : NO_MODEL;
        say(ready ? await writeRuleReport(ready.id, role, databases, writer) : unanswered);
      }

      writer.write({ type: "finish" });
    },
  });
}

/** The live attempt. False when the model failed or gave no answer. */
async function runTeam(
  role: Role,
  request: AskRequest,
  ready: { id: string; text: string } | undefined,
  databases: Databases,
  models: Models,
  writer: UIMessageStreamWriter<AskMessage>,
  { limits, observe, lead }: Pick<Options, "limits" | "observe" | "lead">,
): Promise<boolean> {
  const budget = createRunBudget(limits);
  const parts = createParts((part) => writer.write(part));
  const run: Run = { role, databases, models, budget, parts, observe };
  const attempt = () =>
    writer.write({
      type: "data-attempt",
      data: { mode: "live", model: models.orchestrator.id },
    });
  const messages: ModelMessage[] = [
    ...request.history.flatMap(({ question, answer }): ModelMessage[] => [
      { role: "user", content: question },
      { role: "assistant", content: answer },
    ]),
    { role: "user", content: ready?.text ?? request.question },
  ];

  let answered = false;
  let failure: string | undefined;
  attempt();
  try {
    const text = {
      start: (id: string) => writer.write({ type: "text-start", id }),
      delta: (id: string, delta: string) => writer.write({ type: "text-delta", id, delta }),
      end: (id: string) => writer.write({ type: "text-end", id }),
      restart: () => {
        attempt();
        parts.replay();
      },
    };
    answered = await streamAnswer(run, messages, text, lead);
  } catch (error) {
    // The name only: a message can quote the question or the answer.
    failure = error instanceof Error ? error.name : "Error";
  } finally {
    parts.close();
    budget.close();
  }

  console.log(
    JSON.stringify({
      question: ready?.id ?? "free",
      experts: [...parts.used.experts],
      tools: parts.used.tools,
      models: [...budget.models],
      ...budget.totals,
      failures: budget.failures,
      durationMs: budget.elapsed(),
      result: answered ? "answered" : (failure ?? "no_answer"),
    }),
  );
  return answered;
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
  const stream = answerQuestion(c.var.user.role, body.data, databases, {
    models: createModels(env),
  });
  if (!stream) return c.json({ error: "not_found" }, 404);
  return createUIMessageStreamResponse({ stream });
});
