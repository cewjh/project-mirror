// A scripted Gemini API behind `fetch`, so the real provider runs and its requests can be inspected.
import { vi } from "vitest";
import type { Call } from "./model.ts";

export type GeminiInput = {
  systemInstruction?: { parts: { text: string }[] };
  contents: { role: string; parts: Record<string, unknown>[] }[];
};
export type GeminiTurn = { text?: string; calls?: Call[] };

const HOST = "https://gemini.test/v1beta";
export const GEMINI = { GEMINI_API_KEY: "test-key", GEMINI_BASE_URL: HOST };

/** Every tool result this agent has been given so far. */
export const resultsIn = (input: GeminiInput) =>
  input.contents.flatMap((message) => message.parts.filter((part) => "functionResponse" in part));

/** `agent` is the name of the expert, or "orchestrator". Undo with `vi.unstubAllGlobals()`. */
export function fakeGemini(script: (input: GeminiInput, agent: string) => GeminiTurn) {
  const requests: { agent: string; input: GeminiInput }[] = [];
  vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const address = String(url instanceof Request ? url.url : url);
    if (!address.startsWith(HOST)) throw new Error(`Unexpected request to ${address}`);
    init?.signal?.throwIfAborted();
    const input = JSON.parse(String(init?.body)) as GeminiInput;
    const system = input.systemInstruction?.parts.map((part) => part.text).join("\n") ?? "";
    const agent = system.match(/You are the (\w+) expert/)?.[1] ?? "orchestrator";
    requests.push({ agent, input });
    const turn = script(input, agent);
    const parts = [
      ...(turn.text ? [{ text: turn.text }] : []),
      ...(turn.calls ?? []).map(([name, args]) => ({
        functionCall: { name, args },
        thoughtSignature: "c2lnbmF0dXJl",
      })),
    ];
    const body = JSON.stringify({
      candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100, totalTokenCount: 1100 },
    });
    return address.includes(":streamGenerateContent")
      ? new Response(`data: ${body}\n\n`, { headers: { "content-type": "text/event-stream" } })
      : new Response(body, { headers: { "content-type": "application/json" } });
  });
  return { requests };
}
