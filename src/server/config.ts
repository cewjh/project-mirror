export const TODAY = "2026-11-30";
export const NEXT_MONTH = "2026-12";

export const MAX_QUESTION_LENGTH = 500;
export const MAX_ANSWER_LENGTH = 10_000;
/** Earlier answers of the same chat that a model gets with a question. */
export const MAX_HISTORY = 5;

/** A chat can be opened for this long after its last question: as long as the session cookie lives. */
export const CHAT_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
/** Per session and user. The oldest chat goes first. */
export const MAX_CHATS = 30;
/** Questions in one chat, which also bounds what opening it has to load. */
export const MAX_TURNS = 30;
/** D1 allows 2 MB per row; the rest of the row is small. */
export const MAX_PARTS_BYTES = 1_900_000;

const FLASH_LITE = "gemini-3.5-flash-lite";

export const MODEL_IDS = {
  expert: FLASH_LITE,
  orchestrator: { production: "gemini-helium", local: FLASH_LITE },
} as const;

export const THINKING_LEVEL: Record<string, "minimal" | "low" | "medium" | "high"> = {
  [FLASH_LITE]: "low",
  "gemini-helium": "low",
};

/** USD per 1M tokens. */
export const PRICES: Record<string, { input: number; output: number }> = {
  [FLASH_LITE]: { input: 0.3, output: 2.5 },
  "gemini-helium": { input: 1.5, output: 7.5 },
};

/** Wrong access codes per day and caller. Others are not affected. */
export const LOGIN_FAILURES_PER_DAY = 10;

/** Per question. Soft limits turn the tools off, hard limits stop the run. */
export const RUN_LIMITS = {
  softCalls: 32,
  softMs: 4 * 60_000,
  softStep: 11,
  hardCalls: 40,
  hardMs: 5 * 60_000,
  agentSteps: 12,
};
export type RunLimits = typeof RUN_LIMITS;

/** A run older than a full attempt is left over from a crash. */
export const STALE_RUN_MS = RUN_LIMITS.hardMs + 60_000;

/** A free Gemini key allows 15 calls per minute and model, so runs with one wait instead of failing. */
export const FREE_KEY_CALLS_PER_MINUTE = 14;

/** Per model call. At busy times Google answered up to a quarter of the calls with 503 (2026-12-28). */
export const MAX_RETRIES = 3;

/** For a stream that breaks after its first output. Only that step runs again, with its own `MAX_RETRIES`. */
export const STREAM_RETRIES = 2;

/** Before each step of the simulated answer; its queries are too fast to follow. About 4 s in all. */
export const SIMULATION_PAUSE_MS = 500;

/** A Worker keeps at most 6 outside connections open. */
export const TOOL_CONCURRENCY = 6;
