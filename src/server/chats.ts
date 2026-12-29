// The saved chats in APP_DB. Every read and write of a chat goes through its owner here.
import {
  type AskMessage,
  type AskRequest,
  type ChatSummary,
  type TurnStatus,
  visibleParts,
} from "../shared/ask.ts";
import type { Role } from "./access.ts";
import {
  CHAT_LIFETIME_MS,
  MAX_ANSWER_LENGTH,
  MAX_CHATS,
  MAX_HISTORY,
  MAX_PARTS_BYTES,
  MAX_TURNS,
  STALE_RUN_MS,
} from "./config.ts";

/**
 * All three have to match. The user alone would mix the visitors, who share the three users. The
 * role is that of the time of the answer: a user who loses access also loses the old answers.
 */
export type Owner = { sessionId: string; userId: string; role: Role };

/** `not_found` also stands for a chat of someone else. */
export type Refused = "not_found" | "running" | "full";

type NewTurn = {
  chatId: string;
  turnId: string;
  newChat: boolean;
  retryOf?: string;
  question: string;
  questionId?: string;
};

const MAX_TITLE_LENGTH = 120;
const OWNED = "session_id = ? AND user_id = ? AND role = ? AND updated_at >= ?";
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/** A run that a crash left behind reads as failed. Takes `ago(STALE_RUN_MS)`. */
const STATUS =
  "CASE WHEN status = 'running' AND turns.created_at < ? THEN 'failed' ELSE status END";

export function createChats(db: D1Database, { sessionId, userId, role }: Owner) {
  const owned = () => [sessionId, userId, role, ago(CHAT_LIFETIME_MS)];

  /** The saved turns as JSON text. `parts` stays the text it is: parsing it only costs CPU time. */
  async function turns(chatId: string, turnId?: string): Promise<string[]> {
    const { results } = await db
      .prepare(
        `SELECT turns.id, question, question_id AS questionId, ${STATUS} AS status, parts
         FROM turns JOIN chats ON chats.id = chat_id
         WHERE chat_id = ? AND ${OWNED} ${turnId === undefined ? "" : "AND turns.id = ?"}
         ORDER BY n`,
      )
      .bind(ago(STALE_RUN_MS), chatId, ...owned(), ...(turnId === undefined ? [] : [turnId]))
      .all<{ parts: string | null }>();
    return results.map(
      ({ parts, ...turn }) => `${JSON.stringify(turn).slice(0, -1)},"parts":${parts ?? "[]"}}`,
    );
  }

  return {
    async list(): Promise<ChatSummary[]> {
      const { results } = await db
        .prepare(
          `SELECT id, title, updated_at AS updatedAt FROM chats
           WHERE ${OWNED} ORDER BY updated_at DESC, rowid DESC LIMIT ${MAX_CHATS}`,
        )
        .bind(...owned())
        .all<ChatSummary>();
      return results;
    },

    turns,

    /** Saves the question as running, in one transaction. Returns why not, or null. */
    async start(turn: NewTurn): Promise<Refused | null> {
      const { chatId, turnId, newChat, retryOf = null, question, questionId = null } = turn;
      const now = new Date().toISOString();
      const stale = ago(STALE_RUN_MS);
      const before = [];
      if (newChat) {
        before.push(
          db.prepare("DELETE FROM chats WHERE updated_at < ?").bind(ago(CHAT_LIFETIME_MS)),
          db
            .prepare(
              `INSERT INTO chats (id, session_id, user_id, role, title, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
            )
            .bind(chatId, sessionId, userId, role, question.slice(0, MAX_TITLE_LENGTH), now, now),
          db
            .prepare(
              `DELETE FROM chats WHERE session_id = ? AND user_id = ? AND id NOT IN (
                 SELECT id FROM chats WHERE session_id = ? AND user_id = ?
                 ORDER BY updated_at DESC, rowid DESC LIMIT ${MAX_CHATS})`,
            )
            .bind(sessionId, userId, sessionId, userId),
        );
      }
      if (retryOf) {
        before.push(
          db
            .prepare(
              `DELETE FROM turns WHERE id = ?
               AND chat_id IN (SELECT id FROM chats WHERE id = ? AND ${OWNED})
               AND (status IN ('failed', 'stopped') OR (status = 'running' AND created_at < ?))`,
            )
            .bind(retryOf, chatId, ...owned(), stale),
        );
      }
      const results = await db.batch([
        ...before,
        db
          .prepare(
            `INSERT INTO turns (id, chat_id, question, question_id, status, created_at)
             SELECT ?, id, ?, ?, 'running', ? FROM chats WHERE id = ? AND ${OWNED}
             AND NOT EXISTS (SELECT 1 FROM turns WHERE chat_id = chats.id
               AND (id = ? OR (status = 'running' AND created_at >= ?)))
             AND (SELECT COUNT(*) FROM turns WHERE chat_id = chats.id) < ${MAX_TURNS}
             ON CONFLICT (id) DO NOTHING`,
          )
          .bind(turnId, question, questionId, now, chatId, ...owned(), retryOf, stale),
        db
          .prepare(
            `UPDATE chats SET updated_at = ? WHERE id = ? AND ${OWNED}
             AND EXISTS (SELECT 1 FROM turns WHERE id = ? AND chat_id = chats.id)`,
          )
          .bind(now, chatId, ...owned(), turnId),
      ]);
      if (results[before.length]?.meta.changes === 1) return null;

      const chat = await db
        .prepare(
          `SELECT (SELECT COUNT(*) FROM turns WHERE chat_id = chats.id) AS turns
           FROM chats WHERE id = ? AND ${OWNED}`,
        )
        .bind(chatId, ...owned())
        .first<{ turns: number }>();
      if (!chat) return "not_found";
      return chat.turns >= MAX_TURNS ? "full" : "running";
    },

    /** The last answers a model wrote in this chat, oldest first. Only after `start` allowed it. */
    async history(chatId: string): Promise<AskRequest["history"]> {
      const { results } = await db
        .prepare(
          `SELECT question, answer FROM turns WHERE chat_id = ? AND answer IS NOT NULL
           ORDER BY n DESC LIMIT ${MAX_HISTORY}`,
        )
        .bind(chatId)
        .all<{ question: string; answer: string }>();
      return results.reverse();
    },

    /** Marks a running question as stopped. False when there is no such question. */
    async stop(chatId: string, turnId: string): Promise<boolean> {
      if ((await turns(chatId, turnId)).length === 0) return false;
      await db
        .prepare("UPDATE turns SET status = 'stopped' WHERE id = ? AND status = 'running'")
        .bind(turnId)
        .run();
      return true;
    },

    fail: (turnId: string) => fail(db, turnId),

    /** Deletes a chat and returns its questions that still run, or null when there is no such chat. */
    async remove(chatId: string): Promise<string[] | null> {
      // One transaction, so no question can start between the two.
      const [running, deleted] = await db.batch<{ id: string }>([
        db.prepare("SELECT id FROM turns WHERE chat_id = ? AND status = 'running'").bind(chatId),
        db.prepare(`DELETE FROM chats WHERE id = ? AND ${OWNED}`).bind(chatId, ...owned()),
      ]);
      return deleted?.meta.changes ? (running?.results ?? []).map(({ id }) => id) : null;
    },
  };
}

async function fail(db: D1Database, turnId: string): Promise<void> {
  await db
    .prepare("UPDATE turns SET status = 'failed' WHERE id = ? AND status = 'running'")
    .bind(turnId)
    .run();
}

/**
 * Saves how a question ended. Never rejects: the user has the answer on the screen already. A
 * question that was stopped meanwhile stays stopped, and one of a deleted chat is gone.
 */
export async function saveAnswer(
  db: D1Database,
  turnId: string,
  all: AskMessage["parts"],
  stopped: boolean,
): Promise<void> {
  const parts = visibleParts(all);
  const text = parts.findLast((part) => part.type === "text")?.text ?? "";
  const finished = parts.some((part) => part.type === "data-finished") && text.trim() !== "";
  const status: TurnStatus = stopped ? "stopped" : finished ? "done" : "failed";
  const live = parts.some((part) => part.type === "data-attempt" && part.data.mode === "live");
  const answer = status === "done" && live ? text.slice(0, MAX_ANSWER_LENGTH) : null;
  let json = JSON.stringify(parts);
  if (new TextEncoder().encode(json).length > MAX_PARTS_BYTES) {
    json = JSON.stringify(parts.filter((part) => part.type !== "data-evidence"));
  }
  try {
    await db
      .prepare(
        `UPDATE turns SET parts = ?,
           answer = CASE status WHEN 'running' THEN ? END,
           status = CASE status WHEN 'running' THEN ? ELSE status END
         WHERE id = ?`,
      )
      .bind(json, answer, status, turnId)
      .run();
  } catch (error) {
    // The name only: a message can quote the content.
    console.error("saving the answer failed:", error instanceof Error ? error.name : "Error");
    // Otherwise the chat would wait for this question until it counts as stale.
    await fail(db, turnId).catch(() => {});
  }
}
