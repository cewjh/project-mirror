// Scripted models: each call gets the prompt the SDK built and returns the next turn.
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import type { Models } from "../../src/server/agents/models.ts";

type Options = MockLanguageModelV4["doStreamCalls"][number];
export type Call = [tool: string, input: object];
/** `error` breaks the stream after the text and the tool calls; an object is the error itself. */
type Turn = { text?: string; calls?: Call[]; error?: boolean | object };
export type Script = (options: Options) => Turn | Promise<Turn>;

const usage = {
  inputTokens: { total: 1000, noCache: 1000, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 100, text: 100, reasoning: 0 },
};

let calls = 0;
const toolCalls = (turn: Turn) =>
  (turn.calls ?? []).map(([toolName, input]) => ({
    type: "tool-call" as const,
    toolCallId: `call-${++calls}`,
    toolName,
    input: JSON.stringify(input),
  }));
const finishReason = (turn: Turn) => ({
  unified: turn.calls ? ("tool-calls" as const) : ("stop" as const),
  raw: undefined,
});

function mockModel(script: Script, modelId?: string) {
  return new MockLanguageModelV4({
    modelId,
    async doGenerate(options) {
      const turn = await script(options);
      const text = turn.text ? [{ type: "text" as const, text: turn.text }] : [];
      return {
        content: [...text, ...toolCalls(turn)],
        finishReason: finishReason(turn),
        usage,
        warnings: [],
      };
    },
    async doStream(options) {
      const turn = await script(options);
      const pieces = turn.text?.match(/[\s\S]{1,50}/g) ?? [];
      const text = turn.text
        ? [
            { type: "text-start" as const, id: "t" },
            ...pieces.map((delta) => ({ type: "text-delta" as const, id: "t", delta })),
            { type: "text-end" as const, id: "t" },
          ]
        : [];
      const end = turn.error
        ? [
            ...toolCalls(turn),
            {
              type: "error" as const,
              error: turn.error === true ? new Error("broken stream") : turn.error,
            },
          ]
        : [
            ...toolCalls(turn),
            { type: "finish" as const, usage, finishReason: finishReason(turn) },
          ];
      return {
        // Only takes the waiting out of a retry.
        response: { headers: { "retry-after-ms": "0" } },
        stream: simulateReadableStream({
          chunks: [{ type: "stream-start" as const, warnings: [] }, ...text, ...end],
          initialDelayInMs: null,
          chunkDelayInMs: null,
        }),
      };
    },
  });
}

export function mockModels(orchestrator: Script, expert: Script) {
  const models = {
    orchestrator: mockModel(orchestrator, "gemini-helium"),
    expert: mockModel(expert, "gemini-3.5-flash-lite"),
  };
  const settings: Models = {
    orchestrator: { id: "gemini-helium", model: models.orchestrator },
    expert: { id: "gemini-3.5-flash-lite", model: models.expert },
  };
  return { ...models, settings };
}

export const systemOf = (options: Options) =>
  options.prompt
    .filter((message) => message.role === "system")
    .map((message) => message.content)
    .join("\n");

export const expertOf = (options: Options) =>
  systemOf(options).match(/You are the (\w+) expert/)?.[1] ?? "";

export const toolNames = (options: Options) => (options.tools ?? []).map((tool) => tool.name);

/** The tool results the model has been given so far, oldest first. */
export function resultsOf(options: Options): { toolName: string; value: string }[] {
  return options.prompt.flatMap((message) =>
    message.role === "tool"
      ? message.content.flatMap((part) =>
          part.type === "tool-result"
            ? [{ toolName: part.toolName, value: JSON.stringify(part.output) }]
            : [],
        )
      : [],
  );
}

export const askExpert = (expert: string): Call => [
  "ask_expert",
  { expert, question: `Kasım için ${expert} durumu nedir?`, purpose: `${expert} soruluyor` },
];
export const query = (sql: string): Call => ["run_query", { sql, purpose: "Sorgu çalıştırılıyor" }];
