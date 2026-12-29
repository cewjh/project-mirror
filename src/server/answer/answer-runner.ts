import { createUIMessageStreamResponse } from "ai";
import type { AskRequest } from "../../shared/ask.ts";
import type { Role } from "../access.ts";
import { createModels } from "../agents/models.ts";
import { createTracing } from "../agents/tracing.ts";
import { saveAnswer } from "../chats.ts";
import { SIMULATION_PAUSE_MS } from "../config.ts";
import { createLimiter } from "../limits.ts";
import type { AppEnv } from "../session.ts";
import { answerQuestion } from "./answer-question.ts";

/** Written by the Worker after its session check. Nothing else can reach the object. */
export type RunnerCall = { role: Role; sessionId: string; turnId: string; request: AskRequest };

/**
 * Answers one question, the one it is named after, and saves the answer in APP_DB; it stores
 * nothing itself. A Durable Object for two reasons. Its CPU time: a question needs up to about
 * 220 ms, over the 10 ms of Workers Free. Under the same load a plain Worker was stopped now and
 * then and an object never was (measured 2026-12-26). And it goes on working when the browser is
 * gone, until the user stops it through `/stop`.
 * No DurableObject base class, because only its RPC needs that and the tests run in Node.
 */
export class AnswerRunner {
  readonly #state: Pick<DurableObjectState, "waitUntil">;
  readonly #env: AppEnv["Bindings"];
  readonly #stop = new AbortController();

  constructor(state: Pick<DurableObjectState, "waitUntil">, env: AppEnv["Bindings"]) {
    this.#state = state;
    this.#env = env;
  }

  async fetch(incoming: Request): Promise<Response> {
    if (new URL(incoming.url).pathname === "/stop") {
      this.#stop.abort();
      return new Response(null, { status: 204 });
    }
    const { role, sessionId, turnId, request } = (await incoming.json()) as RunnerCall;
    const env = this.#env;
    const { signal } = this.#stop;
    const databases = {
      company: env.COMPANY_DB,
      // A getter, so the finance binding is not even read for a role without access.
      get finance() {
        return env.FINANCE_DB;
      },
    };
    const runId = crypto.randomUUID();
    const stream = answerQuestion(role, request, databases, {
      models: createModels(env),
      limiter: import.meta.env.DEV ? undefined : createLimiter(env.APP_DB, sessionId),
      signal,
      simulation: { pauseMs: import.meta.env.MODE === "test" ? 0 : SIMULATION_PAUSE_MS },
      runId,
      tracing: env.OTLP && createTracing(env.OTLP, runId, role),
      onEnd: (parts) => saveAnswer(env.APP_DB, turnId, parts, signal.aborted),
    });
    // The Worker has checked the ready question already.
    if (!stream) throw new Error("Unknown ready question");
    // A browser that leaves cancels only its own half. The other half is read to the end.
    const [shown, kept] = stream.tee();
    this.#state.waitUntil(readToEnd(kept));
    return createUIMessageStreamResponse({ stream: shown });
  }
}

async function readToEnd(stream: ReadableStream<unknown>) {
  const reader = stream.getReader();
  while (!(await reader.read()).done);
}
