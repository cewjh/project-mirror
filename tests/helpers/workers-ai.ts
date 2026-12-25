// A scripted Workers AI binding, so the real provider runs and its request can be inspected.
import type { Call } from "./model.ts";

export type AiInput = {
  messages: { role: string; content?: unknown }[];
  tools?: { function: { name: string } }[];
  chat_template_kwargs?: unknown;
  stream?: boolean;
};
export type AiTurn = { text?: string; calls?: Call[]; fail?: boolean };

const usage = { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 };

export function fakeAi(script: (input: AiInput, turn: number) => AiTurn) {
  const requests: { model: string; input: AiInput }[] = [];
  const AI = {
    async run(model: string, input: AiInput) {
      requests.push({ model, input });
      const turn = script(input, requests.length - 1);
      if (turn.fail) throw new Error("workers ai is down");
      const calls = turn.calls?.map(([name, args], index) => ({
        index,
        id: `ai-${requests.length}-${index}`,
        type: "function",
        function: { name, arguments: JSON.stringify(args) },
      }));
      const chunks = [
        { choices: [{ delta: { content: turn.text ?? "", tool_calls: calls } }] },
        { choices: [{ delta: {}, finish_reason: calls ? "tool_calls" : "stop" }], usage },
      ];
      const body = [...chunks.map((chunk) => JSON.stringify(chunk)), "[DONE]"]
        .map((data) => `data: ${data}\n\n`)
        .join("");
      // The provider asks for the raw response.
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    },
  } as unknown as Ai;
  return { AI, requests };
}
