import { generateText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { paced } from "../../src/server/agents/pace.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(id: string) {
  const starts: number[] = [];
  const begun = Date.now();
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      starts.push(Math.round((Date.now() - begun) / 1000));
      return {
        content: [{ type: "text", text: "ok" }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });
  return { starts, model: paced(id, model, 2) };
}

test("calls over the limit wait for the next minute, also when sent together", async () => {
  const { starts, model } = setup("pace-a");
  const calls = Promise.all([1, 2, 3, 4, 5].map(() => generateText({ model, prompt: "x" })));
  await vi.advanceTimersByTimeAsync(130_000);
  await calls;
  expect(starts).toEqual([0, 0, 61, 61, 122]);
});

test("a stopped run does not keep waiting", async () => {
  const { starts, model } = setup("pace-b");
  const stop = new AbortController();
  const ask = () => generateText({ model, prompt: "x", abortSignal: stop.signal, maxRetries: 0 });
  await Promise.all([ask(), ask()]);
  const third = expect(ask()).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(1_000);
  stop.abort();
  await third;
  expect(starts).toHaveLength(2);
});
