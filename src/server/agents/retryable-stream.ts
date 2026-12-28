// The SDK retries a call that fails, but not a stream that was opened and then breaks. As long as no
// content has arrived, nothing was shown yet, so such a stream is turned into a failed call.
import { APICallError, wrapLanguageModel } from "ai";
import type { Model } from "./models.ts";

/** Parts that a provider sends before any content. */
const PREAMBLE = ["stream-start", "response-metadata", "raw"];

async function failEarly<Part extends { type: string }>(stream: ReadableStream<Part>) {
  const reader = stream.getReader();
  const first: Part[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (value?.type === "error") {
      await reader.cancel().catch(() => {});
      throw new APICallError({
        message: "The stream broke before its first content",
        url: "",
        requestBodyValues: {},
        isRetryable: true,
      });
    }
    if (value) first.push(value);
    if (done || !PREAMBLE.includes(value.type)) break;
  }
  return new ReadableStream<Part>({
    async pull(output) {
      const next = first.shift();
      if (next) return output.enqueue(next);
      const { done, value } = await reader.read();
      if (done) output.close();
      else output.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
}

export const retryableStream = (model: Model): Model =>
  wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      async wrapStream({ doStream }) {
        const { stream, ...rest } = await doStream();
        return { ...rest, stream: await failEarly(stream) };
      },
    },
  });
