import { simulateReadableStream, streamText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { expect, test } from "vitest";
import { retryableStream } from "../../src/server/agents/retryable-stream.ts";

test("a stream that breaks before its first content is retried, a later break is not", async () => {
  const start = { type: "stream-start" as const, warnings: [] };
  const broken = { type: "error" as const, error: new Error("high demand") };
  const text = [
    { type: "text-start" as const, id: "1" },
    { type: "text-delta" as const, id: "1", delta: "ok" },
  ];
  const finish = {
    type: "finish" as const,
    finishReason: { unified: "stop" as const, raw: undefined },
    usage: {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    },
  };
  const run = async (streams: object[][]) => {
    let calls = 0;
    const model = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({ chunks: (streams[calls++] ?? []) as never[] }),
      }),
    });
    const parts: string[] = [];
    const result = streamText({
      model: retryableStream(model),
      prompt: "x",
      maxRetries: 1,
      onError: () => {},
    });
    for await (const part of result.stream) parts.push(part.type);
    return { calls, failed: parts.includes("error"), text: parts.includes("text-delta") };
  };
  const good = [start, ...text, { type: "text-end", id: "1" }, finish];
  expect(await run([[start, broken], good])).toEqual({
    calls: 2,
    failed: false,
    text: true,
  });
  expect(await run([[start, ...text, broken], good])).toEqual({
    calls: 1,
    failed: true,
    text: true,
  });
});
