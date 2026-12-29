import { DefaultChatTransport } from "ai";
import type { ScreenMessage } from "../chats.ts";

type Callbacks = {
  onUnauthorized: () => void;
  /** The chat is not as this page thinks: deleted, or changed in another tab. */
  onOutdated: (question: string) => void;
};

export class AskTransport extends DefaultChatTransport<ScreenMessage> {
  constructor({ onUnauthorized, onOutdated }: Callbacks) {
    super({
      api: "/api/ask",
      // Exactly the body of askRequestSchema: the server has the earlier messages.
      prepareSendMessagesRequest: ({ body }) => ({ body: body ?? {} }),
      fetch: async (input, init) => {
        const response = await fetch(input, init);
        if (response.status === 401) onUnauthorized();
        if (response.status === 404 || response.status === 409) {
          onOutdated(JSON.parse(String(init?.body)).question);
        }
        return response;
      },
    });
  }
}
