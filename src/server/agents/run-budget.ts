// One object per question. Every model call of every agent passes through it, retries included.
import { APICallError, type PrepareStepFunction, type ToolSet, wrapLanguageModel } from "ai";
import { FALLBACK_MODEL, PRICES, RUN_LIMITS, type RunLimits, USD_PER_NEURON } from "../config.ts";
import type { Model } from "./models.ts";

export const TOOLS_OFF =
  "The limit for this question is reached and your tools are off. Write your answer now from what you already have, and say clearly what is missing.";

export function costOf(modelId: string, inputTokens: number, outputTokens: number): number {
  const price = PRICES[modelId];
  if (!price) return 0;
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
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
  // costUsd is the Gemini cost; the fallback model is counted in neurons.
  const totals = { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, neurons: 0 };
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
    const cost = costOf(modelId, input, output);
    if (modelId === FALLBACK_MODEL) totals.neurons += cost / USD_PER_NEURON;
    else totals.costUsd += cost;
  };

  // The status or name only: a message can quote the question.
  const fail = (error: unknown): never => {
    const status = APICallError.isInstance(error) ? error.statusCode : undefined;
    const reason = String(status ?? (error instanceof Error ? error.name : "Error"));
    failures[reason] = (failures[reason] ?? 0) + 1;
    throw error;
  };

  return {
    totals,
    models,
    failures,
    elapsed,
    signal: controller.signal,
    wrap: (model: Model) =>
      wrapLanguageModel({
        model,
        middleware: {
          specificationVersion: "v4",
          async wrapGenerate({ doGenerate, model: { modelId } }) {
            count(modelId);
            const result = await doGenerate().then(null, fail);
            add(modelId, result.usage);
            return result;
          },
          async wrapStream({ doStream, model: { modelId } }) {
            count(modelId);
            const { stream, ...rest } = await doStream().then(null, fail);
            type Part = typeof stream extends ReadableStream<infer P> ? P : never;
            const counted = new TransformStream<Part, Part>({
              transform(part, output) {
                if (part.type === "finish") add(modelId, part.usage);
                output.enqueue(part);
              },
            });
            return { ...rest, stream: stream.pipeThrough(counted) };
          },
        },
      }),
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
