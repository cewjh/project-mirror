// The SDK retries a call that fails, but not a stream that was opened and then breaks. Until the first
// text nothing was shown and no tool has run, so such a break is turned into a failed call. A break
// after that is the orchestrator's to handle (`streamAnswer`).
import { APICallError, wrapLanguageModel } from "ai";
import type { Model } from "./models.ts";

const statusOf = (error: unknown) => {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === "number" ? status : undefined;
};

/** Tool calls are held until the stream has ended well: a step that breaks never runs a tool. */
async function holdUntilSafe<Part extends { type: string }>(stream: ReadableStream<Part>) {
  const reader = stream.getReader();
  let held: Part[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value.type === "error") {
      const { error } = value as { error?: unknown };
      await reader.cancel().catch(() => {});
      throw new APICallError({
        message: "The stream broke before its first text",
        url: "",
        requestBodyValues: {},
        statusCode: statusOf(error),
        isRetryable: true,
      });
    }
    held.push(value);
    if (value.type === "text-delta") break;
  }
  let holding = held.some((part) => part.type.startsWith("tool-"));
  return new ReadableStream<Part>({
    async pull(output) {
      for (;;) {
        if (!holding && held.length > 0) {
          for (const part of held) output.enqueue(part);
          held = [];
          return;
        }
        const { done, value } = await reader.read();
        if (done) {
          for (const part of held) output.enqueue(part);
          return output.close();
        }
        if (value.type === "error") held = [];
        else if (value.type.startsWith("tool-")) holding = true;
        if (!holding || value.type === "error") return output.enqueue(value);
        held.push(value);
      }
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
        return { ...rest, stream: await holdUntilSafe(stream) };
      },
    },
  });
