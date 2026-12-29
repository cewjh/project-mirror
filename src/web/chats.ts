// The saved chats: requests, and how a saved question becomes messages of the screen.
import type { UIMessage } from "ai";
import type { AskMessage, ChatSummary, SavedTurn, TurnStatus } from "../shared/ask.ts";
import { post } from "./session.ts";

/** On the question. `status` is what the server says; it is missing while this page asks itself. */
type Metadata = { questionId?: string; status?: TurnStatus };
export type ScreenMessage = UIMessage<
  Metadata,
  AskMessage extends UIMessage<never, infer Data> ? Data : never
>;

export const toMessages = ({ id, question, questionId, status, parts }: SavedTurn) => {
  const metadata: Metadata = { status, ...(questionId && { questionId }) };
  const messages: ScreenMessage[] = [
    { id, role: "user", parts: [{ type: "text", text: question }], metadata },
  ];
  if (parts.length > 0) messages.push({ id: `${id}-answer`, role: "assistant", parts });
  return messages;
};

/** Puts what the server knows about the last question in the place of what the page has. */
export function withSaved(messages: ScreenMessage[], turn: SavedTurn): ScreenMessage[] {
  const at = messages.findIndex((message) => message.id === turn.id);
  return at === -1 ? messages : [...messages.slice(0, at), ...toMessages(turn)];
}

/** For a question the server does not know, or cannot be asked about. */
export const withStatus = (messages: ScreenMessage[], id: string, status: TurnStatus) =>
  messages.map((message) =>
    message.id === id ? { ...message, metadata: { ...message.metadata, status } } : message,
  );

type Failed = "missing" | "offline" | "unauthorized";

async function load<T>(path: string): Promise<T | Failed> {
  try {
    const response = await fetch(path);
    if (response.status === 404) return "missing";
    if (response.status === 401) return "unauthorized";
    return response.ok ? ((await response.json()) as T) : "offline";
  } catch {
    return "offline";
  }
}

const path = (chatId: string, turnId?: string) =>
  `/api/chats/${encodeURIComponent(chatId)}${turnId ? `/turns/${turnId}` : ""}`;

export const loadChats = () => load<{ chats: ChatSummary[] }>("/api/chats");
export const loadChat = (chatId: string) => load<{ turns: SavedTurn[] }>(path(chatId));
export const loadTurn = (chatId: string, turnId: string) =>
  load<{ turn: SavedTurn }>(path(chatId, turnId));

const STOP_TRIES = 5;
const STOP_WAIT_MS = 400;

/**
 * A stop can overtake its question, which the server then does not know yet, so it is sent again.
 * A stop that fails needs no message: the next question then shows that this one still runs.
 */
export async function stopTurn(chatId: string, turnId: string): Promise<void> {
  for (let i = 0; i < STOP_TRIES; i++) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, STOP_WAIT_MS));
    const response = await post(`${path(chatId, turnId)}/stop`, {}).catch(() => null);
    if (response && response.status !== 404) return;
  }
}

/** A chat that is gone already counts as deleted. */
export const deleteChat = (chatId: string) =>
  fetch(path(chatId), { method: "DELETE" }).then(
    ({ ok, status }) => ok || status === 404,
    () => false,
  );
