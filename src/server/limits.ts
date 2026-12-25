// Daily limits and counters in APP_DB. Days are UTC; the limit values come from `settings`.
// Only runs of a live model are counted. Local development uses none of this.
import { LOGIN_FAILURES_PER_DAY, STALE_RUN_MS } from "./config.ts";

export type Refusal = "daily" | "busy";
export type Usage = { costUsd: number; neurons: number };
export type Reservation = { release(usage: Usage): Promise<void> };

const day = (date: Date) => date.toISOString().slice(0, 10);
const setting = (key: string) => `(SELECT value FROM settings WHERE key = '${key}')`;

export function createLimiter(db: D1Database, sessionId: string) {
  return {
    /** Whether today's spending of each model is still below its limit. */
    async budgets(): Promise<{ gemini: boolean; gemma: boolean }> {
      const row = await db
        .prepare(
          `SELECT COALESCE(SUM(cost_usd), 0) < ${setting("gemini_daily_budget_usd")} AS gemini,
             COALESCE(SUM(neurons), 0) < ${setting("gemma_daily_neurons")} AS gemma
           FROM usage_daily WHERE day = ?`,
        )
        .bind(day(new Date()))
        .first<{ gemini: number; gemma: number }>();
      return { gemini: Boolean(row?.gemini), gemma: Boolean(row?.gemma) };
    },

    /**
     * Takes a place and counts the question in one transaction, so two requests cannot both take
     * the last one. The active runs are those of all sessions: new cookies cannot open more, which
     * also bounds how far the daily budgets can be overrun by runs already under way.
     */
    async reserve(): Promise<Reservation | { refused: Refusal }> {
      const now = new Date();
      const today = day(now);
      const id = crypto.randomUUID();
      const stale = new Date(now.getTime() - STALE_RUN_MS).toISOString();
      const results = await db.batch([
        db.prepare("DELETE FROM active_runs WHERE started_at < ?").bind(stale),
        db
          .prepare(
            `INSERT INTO active_runs (id, user_id, started_at) SELECT ?, ?, ?
             WHERE (SELECT COUNT(*) FROM active_runs) < ${setting("max_active_runs")}
             AND COALESCE((SELECT questions FROM usage_daily WHERE day = ? AND user_id = ?), 0)
               < ${setting("daily_question_limit")}`,
          )
          .bind(id, sessionId, now.toISOString(), today, sessionId),
        db
          .prepare(
            `INSERT INTO usage_daily (day, user_id, questions)
             SELECT ?, user_id, 1 FROM active_runs WHERE id = ?
             ON CONFLICT (day, user_id) DO UPDATE SET questions = questions + 1`,
          )
          .bind(today, id),
      ]);

      if (results[1]?.meta.changes !== 1) {
        const used = await db
          .prepare(
            `SELECT COALESCE((SELECT questions FROM usage_daily WHERE day = ? AND user_id = ?), 0)
               >= ${setting("daily_question_limit")} AS full`,
          )
          .bind(today, sessionId)
          .first<{ full: number }>();
        return { refused: used?.full ? "daily" : "busy" };
      }

      return {
        async release({ costUsd, neurons }) {
          await db.batch([
            db.prepare("DELETE FROM active_runs WHERE id = ?").bind(id),
            db
              .prepare(
                `UPDATE usage_daily SET cost_usd = cost_usd + ?, neurons = neurons + ?
                 WHERE day = ? AND user_id = ?`,
              )
              .bind(costUsd, neurons, today, sessionId),
          ]);
        },
      };
    },
  };
}

export type Limiter = ReturnType<typeof createLimiter>;

/**
 * Counts one login attempt of a caller, or returns null when today's failures are used up. A right
 * code is taken off again. Only a hash of the caller is stored, in the same table as the usage.
 */
export async function countLogin(db: D1Database, caller: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(caller));
  const key = `login:${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")}`;
  const today = day(new Date());
  const counted = await db
    .prepare(
      `INSERT INTO usage_daily (day, user_id, questions) VALUES (?, ?, 1)
       ON CONFLICT (day, user_id) DO UPDATE SET questions = questions + 1 WHERE questions < ?
       RETURNING questions`,
    )
    .bind(today, key, LOGIN_FAILURES_PER_DAY)
    .first();
  if (!counted) return null;
  return {
    async forget() {
      await db
        .prepare("UPDATE usage_daily SET questions = questions - 1 WHERE day = ? AND user_id = ?")
        .bind(today, key)
        .run();
    },
  };
}
