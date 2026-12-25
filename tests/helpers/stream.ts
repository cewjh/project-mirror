import { readUIMessageStream } from "ai";
import type { AskMessage } from "../../src/shared/ask.ts";

/** The chunks of a UI message stream response. */
export async function chunksOf(response: Response) {
  const body = await response.text();
  return body
    .split("\n")
    .filter((line) => line.startsWith("data: {"))
    .map((line) => JSON.parse(line.slice(6)));
}

export const textOf = (chunks: { type: string; delta?: string }[]) =>
  chunks
    .filter((chunk) => chunk.type === "text-delta")
    .map((chunk) => chunk.delta)
    .join("");

/** The message parts the browser holds at the end, assembled by the AI SDK itself. */
export async function messageParts(chunks: object[]): Promise<AskMessage["parts"]> {
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  let parts: AskMessage["parts"] = [];
  for await (const message of readUIMessageStream<AskMessage>({ stream })) parts = message.parts;
  return parts;
}
