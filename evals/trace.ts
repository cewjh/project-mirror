import type { Role } from "../src/server/access.ts";
import type { ToolObservation } from "../src/server/agents/run.ts";
import type { Attempt, Step } from "../src/shared/ask.ts";
import type { Chart } from "../src/shared/chart.ts";

export type ModelCall = {
  agent: string;
  model: string;
  startedAt: number;
  endedAt: number;
  inputTokens: number;
  outputTokens: number;
  text: string;
  /** Also calls the SDK refused, such as an invalid chart block. */
  toolCalls: { name: string; input: string }[];
  toolsOff: boolean;
  /** HTTP status or error name only. */
  error?: string;
};

export type Trace = {
  caseId: string;
  config: string;
  role: Role;
  question: string;
  attempts: Attempt[];
  steps: Step[];
  charts: Chart[];
  /** What the browser would show: the text after the latest attempt. */
  answer: string;
  /** The model answered, not the rule-based report. */
  answered: boolean;
  tools: ToolObservation[];
  models: ModelCall[];
  durationMs: number;
  costUsd: number;
  /** A rate limit was hit; "daily" means no more calls today. */
  quota?: "minute" | "daily";
};
