// One object per question. Every model call of every agent passes through it, retries included.
import { type PrepareStepFunction, type ToolSet, wrapLanguageModel } from "ai";
import { PRICES, RUN_LIMITS, type RunLimits } from "../config.ts";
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

export function createRunBudget(limits: RunLimits = RUN_LIMITS) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("Run time limit")), limits.hardMs);
  const totals = { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  const models = new Set<string>();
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

  return {
    totals,
    models,
    elapsed,
    signal: controller.signal,
    wrap: (model: Model) =>
      wrapLanguageModel({
        model,
        middleware: {
          specificationVersion: "v4",
          async wrapGenerate({ doGenerate, model: { modelId } }) {
            count(modelId);
            const result = await doGenerate();
            add(modelId, result.usage);
            return result;
          },
          async wrapStream({ doStream, model: { modelId } }) {
            count(modelId);
            const { stream, ...rest } = await doStream();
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
