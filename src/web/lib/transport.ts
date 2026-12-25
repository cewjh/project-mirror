import { DefaultChatTransport, type UIMessage, type UIMessageChunk } from "ai";
import type { AskMessage } from "../../shared/ask.ts";

export type ScreenMessage = UIMessage<
  never,
  (AskMessage extends UIMessage<never, infer Data> ? Data : never) & {
    note: string;
    finished: true;
  }
>;

/**
 * Two facts of the stream get lost in a message, so they become data parts here: which text is the
 * `note`, and that the server finished. An aborted or dropped stream has no `finish`.
 */
function keepFacts() {
  let note = "";
  return new TransformStream<UIMessageChunk, UIMessageChunk>({
    transform(chunk, controller) {
      if (chunk.type === "finish") controller.enqueue({ type: "data-finished", data: true });
      if (!("id" in chunk) || chunk.id !== "note" || !chunk.type.startsWith("text-")) {
        controller.enqueue(chunk);
      } else if (chunk.type === "text-delta") {
        note += chunk.delta;
        controller.enqueue({ type: "data-note", id: "note", data: note });
      }
    },
  });
}

export class AskTransport extends DefaultChatTransport<ScreenMessage> {
  constructor(onUnauthorized: () => void) {
    super({
      api: "/api/ask",
      // Exactly the body of askRequestSchema, no chat id or message list.
      prepareSendMessagesRequest: ({ body }) => ({ body: body ?? {} }),
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        if (response.status === 401) onUnauthorized();
        return response;
      },
    });
  }

  protected override processResponseStream(stream: ReadableStream<Uint8Array>) {
    return super.processResponseStream(stream).pipeThrough(keepFacts());
  }
}
