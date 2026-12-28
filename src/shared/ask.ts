// The contract of POST /api/ask, used by the server and the browser.
import type { UIMessage } from "ai";
import { z } from "zod";
import { MAX_ANSWER_LENGTH, MAX_HISTORY, MAX_QUESTION_LENGTH } from "../server/config.ts";
import type { Chart } from "./chart.ts";

const question = z.string().trim().min(1).max(MAX_QUESTION_LENGTH);

export const askRequestSchema = z.object({
  question,
  questionId: z.string().max(50).optional(),
  history: z
    .array(z.object({ question, answer: z.string().max(MAX_ANSWER_LENGTH) }))
    .max(MAX_HISTORY)
    .default([]),
});

export type AskRequest = z.infer<typeof askRequestSchema>;

/** `data-attempt`: the browser shows only what follows the latest one, see `visibleParts`. */
export type Attempt = { mode: "live" | "rules" | "simulation"; model: string | null };

type StepStatus = "running" | "done" | "failed";

/**
 * Why a model call failed: `busy` 503, `quota` 429, `server` any other 5xx, `connection` no answer
 * at all, `interrupted` the answer broke off. Never the error text, which can quote the question.
 */
export type RetryReason = "busy" | "quota" | "server" | "connection" | "interrupted" | "unknown";

/** A failed model call that is being tried again. `attempt` is missing where the SDK does not say it. */
export type Retry = { reason: RetryReason; attempt?: number };

/** `data-step`: writing the same id again updates the step. */
export type Step = {
  id: string;
  agent: string;
  purpose: string;
  status: StepStatus;
  tool?: string;
  /** Only on a failed query: the query that the same expert ran next. It may do another job. */
  followUp?: { purpose: string; status: StepStatus };
  /** Only on a failed query without a follow-up: the expert answered with its other query results. */
  continued?: true;
  /** Only on a running `ask_expert`, and only while a model call of that expert is tried again. */
  retry?: Retry;
  /** Only on a failed `ask_expert`: why the expert's last retry failed. */
  failure?: RetryReason;
};

/** `data-evidence`: what a query returned or a document says, exactly as the agent received it. */
export type Evidence = {
  id: string;
  agent: string;
  kind: "query" | "document";
  sql?: string;
  columns?: string[];
  rows?: (string | number | null)[][];
  truncated?: boolean;
  document?: string;
  text?: string;
  notes: string[];
};

/** `data-hidden`: data the question needed but this user may not see. */
export type HiddenData = { area: "finance" | "management_meetings"; unchecked: string };
/**
 * `data-retry`: the coordinator's own retry. It has no step. Null once a call works again.
 * `broken`: the text so far broke off, so it is no answer.
 */
export type CoordinatorRetry = { retry: Retry | null; broken?: true };
/** `data-chart` carries one block of chart.ts. */
export type AskMessage = UIMessage<
  never,
  {
    attempt: Attempt;
    step: Step;
    retry: CoordinatorRetry;
    evidence: Evidence;
    chart: Chart;
    hidden: HiddenData;
  }
>;

/**
 * What the browser shows: the parts after the latest attempt. In a live attempt only the last text
 * counts, because the model may write a remark before it goes on working.
 */
export function visibleParts(parts: AskMessage["parts"]): AskMessage["parts"] {
  const from = parts.findLastIndex((part) => part.type === "data-attempt");
  const current = parts.slice(Math.max(from, 0));
  const [attempt] = current;
  if (attempt?.type !== "data-attempt" || attempt.data.mode !== "live") return current;
  const answer = current.findLast((part) => part.type === "text");
  return current.filter((part) => part.type !== "text" || part === answer);
}
