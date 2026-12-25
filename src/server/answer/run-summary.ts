import type { UIMessageStreamWriter } from "ai";
import type { AskMessage } from "../../shared/ask.ts";

/** Who wrote the answer the user keeps. `explanation`: only a text that says why there is none. */
type Path = "live" | "fallback" | "recorded" | "rules" | "explanation" | "none";
/** Why the Gemini team did not write it. */
type Reason = "no_model" | "budget" | "daily" | "busy" | "failed" | "disconnected";

/**
 * The one log line of a question. Names, counts, and times only: never the question, the answer,
 * SQL, data, or an error message, which can quote them.
 */
export function createRunSummary(start: { runId: string; role: string; question: string }) {
  const started = Date.now();
  let firstTextMs: number | null = null;
  const summary = {
    ...start,
    path: "none" as Path,
    reason: null as Reason | null,
    /** The name of the last error, also when another path answered in the end. */
    error: null as string | null,
    experts: [] as string[],
    tools: {} as Record<string, number>,
    /** Calls that failed or returned an error, such as invalid SQL. The agent may have recovered. */
    failedTools: {} as Record<string, number>,
    models: [] as string[],
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    neurons: 0,
    /** Failed model calls by HTTP status or error name. */
    failures: {} as Record<string, number>,
  };

  return {
    summary,
    /** Notes when the text the user keeps began: each attempt and each later text replaces it. */
    watch: (writer: UIMessageStreamWriter<AskMessage>): UIMessageStreamWriter<AskMessage> => ({
      ...writer,
      write(part) {
        if (part.type === "data-attempt") firstTextMs = null;
        if (part.type === "text-start") firstTextMs = Date.now() - started;
        writer.write(part);
      },
    }),
    log() {
      console.log(JSON.stringify({ ...summary, firstTextMs, durationMs: Date.now() - started }));
    },
  };
}

export type RunSummary = ReturnType<typeof createRunSummary>["summary"];

export const addCounts = (to: Record<string, number>, from: Record<string, number>) => {
  for (const [name, count] of Object.entries(from)) to[name] = (to[name] ?? 0) + count;
};
