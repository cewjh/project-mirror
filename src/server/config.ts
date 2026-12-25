export const TODAY = "2026-11-30";
export const NEXT_MONTH = "2026-12";
/** Version of data/source. A recorded answer is replayed only for the same version. */
export const DATA_VERSION = "2.0";

export const MAX_QUESTION_LENGTH = 500;
export const MAX_ANSWER_LENGTH = 10_000;
export const MAX_HISTORY = 5;

const FLASH_LITE = "gemini-3.5-flash-lite";

/** Runs as one agent on Workers AI when Gemini is unavailable. */
export const FALLBACK_MODEL = "@cf/google/gemma-4-26b-a4b-it";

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
  [FALLBACK_MODEL]: { input: 0.1, output: 0.3 },
};

/** Workers AI counts neurons: 1,000 of them cost 0.011 USD. */
export const USD_PER_NEURON = 0.000011;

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

/** A run older than two full attempts (Gemini, then the fallback) is left over from a crash. */
export const STALE_RUN_MS = 2 * RUN_LIMITS.hardMs + 60_000;

/** A free Gemini key allows 15 calls per minute and model, so local runs wait instead of failing. */
export const LOCAL_CALLS_PER_MINUTE = 14;

/** Before each step of the simulated answer; its queries are too fast to follow. About 4 s in all. */
export const SIMULATION_PAUSE_MS = 500;

/** A Worker keeps at most 6 outside connections open. */
export const TOOL_CONCURRENCY = 6;
