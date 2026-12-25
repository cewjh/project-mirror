// Runs one case through the same answerQuestion path as the API and records everything it did.
import { APICallError, wrapLanguageModel } from "ai";
import type { AgentModel, Model, Models } from "../src/server/agents/models.ts";
import { costOf, TOOLS_OFF } from "../src/server/agents/run-budget.ts";
import { createSingleAgent } from "../src/server/agents/single-agent.ts";
import { answerQuestion, type Options } from "../src/server/answer/answer-question.ts";
import { THINKING_LEVEL } from "../src/server/config.ts";
import { askRequestSchema } from "../src/shared/ask.ts";
import { asD1 } from "../tests/helpers/d1.ts";
import { loadDatabases } from "../tests/helpers/databases.ts";
import type { EvalCase } from "./cases.ts";
import type { ModelCall, Trace } from "./trace.ts";

export type Settings = {
  models: Models;
  mode: "team" | "single-agent";
  thinking?: string;
  config: string;
};

const loaded = loadDatabases();
const databases = { company: asD1(loaded.company), finance: asD1(loaded.finance) };

type Params = Parameters<Extract<Model, { specificationVersion: "v4" }>["doStream"]>[0];

/** Records each model call, and whether a rate limit stopped it. */
function recorded(setting: AgentModel, trace: Trace, thinking?: string): AgentModel {
  const start = (params: Params) => {
    const system = params.prompt.find((message) => message.role === "system")?.content ?? "";
    const expert = String(system).match(/You are the (\w+) expert/)?.[1];
    const single = String(system).includes("decision-support analyst");
    const call: ModelCall = {
      agent: expert ?? (single ? "single_agent" : "orchestrator"),
      model: setting.id,
      startedAt: Date.now(),
      endedAt: Date.now(),
      inputTokens: 0,
      outputTokens: 0,
      text: "",
      toolCalls: [],
      toolsOff: String(system).includes(TOOLS_OFF),
    };
    trace.models.push(call);
    return call;
  };
  const failed = (call: ModelCall, error: unknown) => {
    call.endedAt = Date.now();
    const api = APICallError.isInstance(error) ? error : undefined;
    call.error = String(api?.statusCode ?? (error instanceof Error ? error.name : "Error"));
    if (api?.statusCode === 429 && trace.quota !== "daily") {
      const daily = /per\s?day|daily/i.test(`${api.responseBody} ${api.message}`);
      trace.quota = daily ? "daily" : "minute";
    }
  };
  type Usage = {
    inputTokens: { total: number | undefined };
    outputTokens: { total: number | undefined };
  };
  const finished = (call: ModelCall, usage: Usage) => {
    call.endedAt = Date.now();
    call.inputTokens = usage.inputTokens.total ?? 0;
    call.outputTokens = usage.outputTokens.total ?? 0;
  };

  const model = wrapLanguageModel({
    model: setting.model,
    middleware: {
      specificationVersion: "v4",
      async wrapGenerate({ doGenerate, params }) {
        const call = start(params);
        try {
          const result = await doGenerate();
          for (const part of result.content) {
            if (part.type === "text") call.text += part.text;
            if (part.type === "tool-call") {
              call.toolCalls.push({ name: part.toolName, input: part.input });
            }
          }
          finished(call, result.usage);
          return result;
        } catch (error) {
          failed(call, error);
          throw error;
        }
      },
      async wrapStream({ doStream, params }) {
        const call = start(params);
        const result = await doStream().then(null, (error) => {
          failed(call, error);
          throw error;
        });
        type Part = typeof result.stream extends ReadableStream<infer P> ? P : never;
        const watched = new TransformStream<Part, Part>({
          transform(part, output) {
            if (part.type === "text-delta") call.text += part.delta;
            if (part.type === "tool-call") {
              call.toolCalls.push({ name: part.toolName, input: part.input });
            }
            if (part.type === "finish") finished(call, part.usage);
            if (part.type === "error") failed(call, part.error);
            output.enqueue(part);
          },
        });
        return { ...result, stream: result.stream.pipeThrough(watched) };
      },
    },
  });

  const level = thinking ?? THINKING_LEVEL[setting.id] ?? "low";
  return {
    id: setting.id,
    model,
    providerOptions: { google: { thinkingConfig: { thinkingLevel: level } } },
  };
}

export async function runCase(spec: EvalCase, settings: Settings): Promise<Trace> {
  const trace: Trace = {
    caseId: spec.id,
    config: settings.config,
    role: spec.role,
    question: spec.question,
    attempts: [],
    steps: [],
    charts: [],
    answer: "",
    answered: false,
    tools: [],
    models: [],
    durationMs: 0,
    costUsd: 0,
  };
  const models: Models = {
    orchestrator: recorded(settings.models.orchestrator, trace, settings.thinking),
    expert: recorded(settings.models.expert, trace, settings.thinking),
  };
  const options: Options = {
    models,
    // No recordings: every case is answered live.
    recordings: {},
    observe: (call) => trace.tools.push(call),
    ...(settings.mode === "single-agent" && {
      lead: (run) => createSingleAgent(run, run.models.orchestrator),
    }),
  };
  const request = askRequestSchema.parse({
    question: spec.question,
    questionId: spec.questionId,
    history: spec.history,
    rerun: true,
  });

  const started = Date.now();
  const stream = answerQuestion(spec.role, request, databases, options);
  if (!stream) throw new Error(`${spec.id}: the role cannot ask this ready question`);
  const steps = new Map<string, Trace["steps"][number]>();
  for await (const chunk of stream) {
    if (chunk.type === "data-attempt") {
      trace.attempts.push(chunk.data);
      trace.answer = "";
      trace.charts = [];
    } else if (chunk.type === "data-step") steps.set(chunk.data.id, chunk.data);
    else if (chunk.type === "data-chart") trace.charts.push(chunk.data);
    // As in `visibleParts`: a later text replaces an earlier remark.
    else if (chunk.type === "text-start") trace.answer = "";
    else if (chunk.type === "text-delta") trace.answer += chunk.delta;
  }
  trace.durationMs = Date.now() - started;
  trace.steps = [...steps.values()];
  trace.answered = trace.attempts.at(-1)?.mode === "live";
  trace.costUsd = trace.models.reduce(
    (sum, call) => sum + costOf(call.model, call.inputTokens, call.outputTokens),
    0,
  );
  return trace;
}

/** A run the provider cut short says nothing about the agents, so it is run again later. */
export function isFinished(trace: Trace): boolean {
  if (trace.quota === "daily") return false;
  const providerFailed = trace.models.some(
    (call) => call.error && /^(429|5\d\d)$/.test(call.error),
  );
  const expertFailed = trace.steps.some(
    (step) => step.agent === "orchestrator" && step.status === "failed",
  );
  return !providerFailed || (trace.answered && !expertFailed);
}
