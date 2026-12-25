import { createUIMessageStreamResponse } from "ai";
import type { AskRequest } from "../../shared/ask.ts";
import type { Role } from "../access.ts";
import { createFallbackModel, createModels } from "../agents/models.ts";
import { createLimiter } from "../limits.ts";
import type { AppEnv } from "../session.ts";
import { answerQuestion } from "./answer-question.ts";

/** Written by the Worker after its session check. Nothing else can reach the object. */
export type RunnerCall = { role: Role; sessionId: string; request: AskRequest };

/**
 * Answers one question and stores nothing. A Durable Object only for its CPU time: a question needs
 * up to about 220 ms, over the 10 ms of Workers Free. Under the same load a plain Worker was
 * stopped now and then and an object never was (measured 2026-12-26).
 * No DurableObject base class, because only its RPC needs that and the tests run in Node.
 */
export class AnswerRunner {
  readonly #env: AppEnv["Bindings"];

  constructor(_state: unknown, env: AppEnv["Bindings"]) {
    this.#env = env;
  }

  async fetch(incoming: Request): Promise<Response> {
    const { role, sessionId, request } = (await incoming.json()) as RunnerCall;
    const env = this.#env;
    const databases = {
      company: env.COMPANY_DB,
      // A getter, so the finance binding is not even read for a role without access.
      get finance() {
        return env.FINANCE_DB;
      },
    };
    const stream = answerQuestion(role, request, databases, {
      models: createModels(env),
      fallback: createFallbackModel(env),
      limiter: import.meta.env.DEV ? undefined : createLimiter(env.APP_DB, sessionId),
      signal: incoming.signal,
    });
    if (!stream) return Response.json({ error: "not_found" }, { status: 404 });
    return createUIMessageStreamResponse({ stream });
  }
}
