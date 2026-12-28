// One object per question. Every model call of every agent passes through it, retries included.
import {
  APICallError,
  type PrepareStepFunction,
  StreamProviderError,
  type ToolSet,
  wrapLanguageModel,
} from "ai";
import type { Retry, RetryReason } from "../../shared/ask.ts";
import { MAX_RETRIES, PRICES, RUN_LIMITS, type RunLimits } from "../config.ts";
import type { Model } from "./models.ts";

export const TOOLS_OFF =
  "The limit for this question is reached and your tools are off. Write your answer now from what you already have, and say clearly what is missing.";

export function costOf(modelId: string, inputTokens: number, outputTokens: number): number {
  const price = PRICES[modelId];
  if (!price) return 0;
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
}

/** `waiting`: the call is tried again. `gaveUp`: no retry is left. Neither: a call works again. */
export type OnRetry = (event: { waiting?: Retry; gaveUp?: RetryReason }) => void;

function reasonOf(statusCode: number): RetryReason {
  if (statusCode === 503) return "busy";
  if (statusCode === 429) return "quota";
  return statusCode >= 500 ? "server" : "unknown";
}

/** The first of these shows that a stream works. */
const OUTPUT = ["text-start", "tool-input-start", "tool-call", "finish"];

/** Follows the calls of one agent, which come one after another, and reports the SDK's retries. */
function followRetries(onRetry: OnRetry) {
  let failed = 0; // in a row
  let shown = false;
  const wait = (retry: Retry) => {
    shown = true;
    onRetry({ waiting: retry });
  };
  const failAgain = (reason: RetryReason) => {
    if (++failed > MAX_RETRIES) onRetry({ gaveUp: reason });
    else wait({ reason, attempt: failed });
  };
  return {
    callFailed(error: unknown) {
      // The SDK gives up at once on anything else, such as an invalid key.
      if (!APICallError.isInstance(error) || !error.isRetryable) return;
      failAgain(error.statusCode === undefined ? "connection" : reasonOf(error.statusCode));
    },
    streamBroke(error: unknown, afterOutput: boolean) {
      const { statusCode, isRetryable } = Object(error) as Partial<APICallError>;
      const reason = statusCode === undefined ? "unknown" : reasonOf(statusCode);
      // Before any output the SDK treats it like a failed call, as long as such a retry is left.
      if (!afterOutput && isRetryable && failed < MAX_RETRIES) return failAgain(reason);
      failed = 0;
      wait({ reason: afterOutput ? "interrupted" : reason });
    },
    works() {
      failed = 0;
      if (shown) onRetry({});
      shown = false;
    },
  };
}

type Usage = {
  inputTokens: { total: number | undefined };
  outputTokens: { total: number | undefined };
};

/** `stop` ends the run early, e.g. when the browser is gone. */
export function createRunBudget(limits: RunLimits = RUN_LIMITS, stop?: AbortSignal) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("Run time limit")), limits.hardMs);
  const abort = () => controller.abort(stop?.reason);
  if (stop?.aborted) abort();
  stop?.addEventListener("abort", abort, { once: true });
  const totals = { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  const models = new Set<string>();
  const failures: Record<string, number> = {};
  const elapsed = () => Date.now() - started;

  const count = (modelId: string) => {
    if (totals.calls >= limits.hardCalls || elapsed() >= limits.hardMs) {
      controller.abort(new Error("Run limit"));
    }
    controller.signal.throwIfAborted();
    totals.calls++;
    models.add(modelId);
  };

  const add = (modelId: string, usage: Usage) => {
    const input = usage.inputTokens.total ?? 0;
    const output = usage.outputTokens.total ?? 0;
    totals.inputTokens += input;
    totals.outputTokens += output;
    totals.costUsd += costOf(modelId, input, output);
  };

  // The status or name only: a message can quote the question.
  const note = (error: unknown, prefix = "") => {
    const known = APICallError.isInstance(error) || StreamProviderError.isInstance(error);
    const status = known ? error.statusCode : undefined;
    const reason = prefix + String(status ?? (error instanceof Error ? error.name : "Error"));
    failures[reason] = (failures[reason] ?? 0) + 1;
  };
  const fail = (error: unknown): never => {
    note(error);
    throw error;
  };

  return {
    totals,
    models,
    failures,
    signal: controller.signal,
    /** Counts a failure that no model call reports, such as a stream that breaks halfway. */
    note,
    wrap: (model: Model, onRetry: OnRetry = () => {}) => {
      const retries = followRetries(onRetry);
      const failCall = (error: unknown) => {
        retries.callFailed(error);
        return fail(error);
      };
      return wrapLanguageModel({
        model,
        middleware: {
          specificationVersion: "v4",
          async wrapGenerate({ doGenerate, model: { modelId } }) {
            count(modelId);
            const result = await doGenerate().then(null, failCall);
            retries.works();
            add(modelId, result.usage);
            return result;
          },
          async wrapStream({ doStream, model: { modelId } }) {
            count(modelId);
            const { stream, ...rest } = await doStream().then(null, failCall);
            let output = false;
            type Part = typeof stream extends ReadableStream<infer P> ? P : never;
            const counted = new TransformStream<Part, Part>({
              transform(part, controller) {
                if (part.type === "finish") add(modelId, part.usage);
                if (part.type === "error") retries.streamBroke(part.error, output);
                else if (!output && OUTPUT.includes(part.type)) {
                  output = true;
                  retries.works();
                }
                controller.enqueue(part);
              },
            });
            return { ...rest, stream: stream.pipeThrough(counted) };
          },
        },
      });
    },
    /** Turns the tools off once the run or this agent is near its limit. */
    prepareStep: (instructions: string): PrepareStepFunction<ToolSet> => {
      return ({ stepNumber }) => {
        const soft =
          totals.calls >= limits.softCalls ||
          elapsed() >= limits.softMs ||
          stepNumber >= limits.softStep - 1;
        return soft
          ? { activeTools: [], instructions: `${instructions}\n\n${TOOLS_OFF}` }
          : undefined;
      };
    },
    /** Stops whatever still runs and releases the timer. */
    close() {
      clearTimeout(timer);
      controller.abort(new Error("Run is over"));
    },
  };
}

export type RunBudget = ReturnType<typeof createRunBudget>;
