import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import { Hono } from "hono";
import {
  type AskMessage,
  type AskRequest,
  type Attempt,
  askRequestSchema,
} from "../../shared/ask.ts";
import type { Role } from "../access.ts";
import type { AppEnv } from "../session.ts";
import { readyQuestionsFor } from "./ready-questions.ts";
import { findRecorded } from "./recorded.ts";
import { type Databases, writeRuleReport } from "./rule-report.ts";

const NO_MODEL =
  "Serbest soruları yanıtlayacak bir yapay zekâ modeli şu anda kullanılamıyor. Lütfen hazır sorulardan birini seçin.";

/** Null when the question id does not exist for this role. */
export function answerQuestion(
  role: Role,
  request: AskRequest,
  databases: Databases,
  recordings?: Record<string, unknown>,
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
      } else {
        // The model attempt of the later commits goes here, with the stored text of a ready question.
        attempt({ mode: "rules", model: null });
        say(ready ? await writeRuleReport(ready.id, role, databases, writer) : NO_MODEL);
      }

      writer.write({ type: "finish" });
    },
  });
}

export const askRoutes = new Hono<AppEnv>().post("/ask", async (c) => {
  const body = askRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "invalid_request" }, 400);
  const env = c.env;
  const stream = answerQuestion(c.var.user.role, body.data, {
    company: env.COMPANY_DB,
    // A getter, so the finance binding is not even read for a role without access.
    get finance() {
      return env.FINANCE_DB;
    },
  });
  if (!stream) return c.json({ error: "not_found" }, 404);
  return createUIMessageStreamResponse({ stream });
});
