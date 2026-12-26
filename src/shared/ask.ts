// The contract of POST /api/ask, used by the server and the browser.
import type { UIMessage } from "ai";
import { z } from "zod";
import { MAX_ANSWER_LENGTH, MAX_HISTORY, MAX_QUESTION_LENGTH } from "../server/config.ts";
import type { Chart } from "./chart.ts";

const question = z.string().trim().min(1).max(MAX_QUESTION_LENGTH);

export const askRequestSchema = z.object({
  question,
  questionId: z.string().max(50).optional(),
  rerun: z.boolean().optional(),
  history: z
    .array(z.object({ question, answer: z.string().max(MAX_ANSWER_LENGTH) }))
    .max(MAX_HISTORY)
    .default([]),
});

/** `data-attempt`: the browser shows only what follows the latest one, see `visibleParts`. */
export const attemptSchema = z.object({
  mode: z.enum(["live", "recorded", "rules", "simulation"]),
  model: z.string().nullable(),
  recordedAt: z.string().optional(),
});

/** `data-step`: writing the same id again updates the step. */
export const stepSchema = z.object({
  id: z.string(),
  agent: z.string(),
  purpose: z.string(),
  status: z.enum(["running", "done", "failed"]),
  tool: z.string().optional(),
  /** Only on a failed query: the query that the same expert ran next. It may do another job. */
  followUp: z
    .object({ purpose: z.string(), status: z.enum(["running", "done", "failed"]) })
    .optional(),
});

/** `data-evidence`: what a query returned or a document says, exactly as the agent received it. */
export const evidenceSchema = z.object({
  id: z.string(),
  agent: z.string(),
  kind: z.enum(["query", "document"]),
  sql: z.string().optional(),
  columns: z.array(z.string()).optional(),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.null()]))).optional(),
  truncated: z.boolean().optional(),
  document: z.string().optional(),
  text: z.string().optional(),
  notes: z.array(z.string()),
});

export type AskRequest = z.infer<typeof askRequestSchema>;
export type Attempt = z.infer<typeof attemptSchema>;
export type Step = z.infer<typeof stepSchema>;
export type Evidence = z.infer<typeof evidenceSchema>;
/** `data-hidden`: data the question needed but this user may not see. */
export type HiddenData = { area: "finance" | "management_meetings"; unchecked: string };
/** `data-chart` carries one block of chart.ts. */
export type AskMessage = UIMessage<
  never,
  { attempt: Attempt; step: Step; evidence: Evidence; chart: Chart; hidden: HiddenData }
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
