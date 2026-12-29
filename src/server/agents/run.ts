// What the agents of one question share, and the live parts their tool calls write.
import type { ToolSet, UIMessageStreamWriter } from "ai";
import type {
  AskMessage,
  Evidence,
  HiddenData,
  Retry,
  RetryReason,
  Step,
} from "../../shared/ask.ts";
import type { Chart } from "../../shared/chart.ts";
import type { DatabaseName, Role } from "../access.ts";
import { notesForReader } from "../data/freshness-notes.ts";
import type { Models } from "./models.ts";
import type { OnRetry, RunBudget } from "./run-budget.ts";
import type { Tracing } from "./tracing.ts";

/** What the agents write. The two others belong to `answer-question.ts`. */
type DataPart = Exclude<
  Extract<Parameters<UIMessageStreamWriter<AskMessage>["write"]>[0], { type: `data-${string}` }>,
  { type: "data-note" | "data-finished" }
>;

export type Run = {
  role: Role;
  databases: Record<DatabaseName, D1Database>;
  models: Models;
  budget: RunBudget;
  parts: Parts;
  /** Production only. */
  tracing?: Tracing;
  /** For the evals only: what each tool call got and returned. Never part of the user's stream. */
  observe?: (call: ToolObservation) => void;
};

export type ToolObservation = {
  agent: string;
  tool: string;
  input: unknown;
  output?: unknown;
  error?: string;
  startedAt: number;
  endedAt: number;
};

/**
 * Writes the data parts of one run. The browser updates a part with a known id in place, so
 * `prefix` keeps a later run's ids apart.
 */
export function createParts(write: (part: DataPart) => void, prefix = "") {
  const used = {
    tools: {} as Record<string, number>,
    failedTools: {} as Record<string, number>,
    experts: new Set<string>(),
  };
  let open = true;
  let count = 0;
  return {
    used,
    nextId: () => `step-${++count}`,
    write(part: DataPart) {
      if (!open) return;
      const id = `${prefix}${part.id}`;
      const data = "id" in part.data ? { ...part.data, id } : part.data;
      write({ ...part, id, data } as DataPart);
    },
    /** After a failed run, late tool calls must not reach the next attempt. */
    close() {
      open = false;
    },
    step(data: Step) {
      this.write({ type: "data-step", id: data.id, data });
    },
    /** The coordinator's own retry; an expert's stands on its step. */
    retry(retry: Retry | null, broken = false) {
      const data = { retry, ...(broken && { broken }) };
      this.write({ type: "data-retry", id: "retry", data });
    },
    chart(data: Chart) {
      const id = `chart-${++count}`;
      this.write({ type: "data-chart", id, data });
    },
    /** One note for each area: a repeated call replaces the earlier one. */
    hidden(data: HiddenData) {
      this.write({ type: "data-hidden", id: `hidden-${data.area}`, data });
    },
  };
}

type Parts = ReturnType<typeof createParts>;

type Input = { purpose: string; sql?: string; name?: string; expert?: string };
type Output = Partial<Pick<Evidence, "columns" | "rows" | "truncated" | "text" | "notes">> & {
  error?: string;
};

/** What the queries of one agent run came to. */
export const createQueryLog = () => ({
  /** Failed queries without a follow-up. The steps of one entry share the outcome of the next query. */
  waiting: [] as { turn: number; steps: Step[] }[],
  gotResult: false,
  failedAgain: false,
});
export type QueryLog = ReturnType<typeof createQueryLog>;

/**
 * After an expert's answer: its failed queries that no later query followed, for example because the
 * model sent a corrected one in the same step. They stay a warning when the expert has no other
 * query result, or when a new query failed as well.
 */
export function markContinued(parts: Parts, { waiting, gotResult, failedAgain }: QueryLog) {
  if (!gotResult || failedAgain) return;
  for (const step of waiting.flatMap((entry) => entry.steps)) {
    parts.step({ ...step, continued: true });
  }
}

/**
 * Adds the live step, and the evidence of a query or document, to every call of these tools. A
 * failed query also shows the query that the agent ran next.
 */
export function tracked(
  run: Pick<Run, "parts" | "observe">,
  agent: string,
  tools: ToolSet,
  log: QueryLog = createQueryLog(),
): ToolSet {
  const { waiting } = log;
  const entries = Object.entries(tools).map(([name, definition]) => {
    const execute = definition.execute as (input: Input, options: unknown) => Promise<Output>;
    const wrapped = async (input: Input, options: unknown) => {
      const { parts } = run;
      const id = parts.nextId();
      const step = { id, agent, purpose: input.purpose, tool: name };
      // Grows with every model step. Queries of one step can wait for a free slot and start after
      // another one failed: only a query of a later step is a reaction to the failure.
      const turn = (options as { messages?: unknown[] } | undefined)?.messages?.length ?? 0;
      const followed: Step[] = [];
      const takeWaiting = () => {
        const next = name === "run_query" ? waiting.findIndex((entry) => entry.turn < turn) : -1;
        if (next < 0) return false;
        followed.push(...(waiting.splice(next, 1)[0]?.steps ?? []));
        return true;
      };
      takeWaiting();
      const follow = (status: Step["status"]) => {
        for (const failed of followed) {
          parts.step({ ...failed, followUp: { purpose: input.purpose, status } });
        }
      };
      parts.used.tools[name] = (parts.used.tools[name] ?? 0) + 1;
      if (name === "ask_expert" && input.expert) parts.used.experts.add(input.expert);
      parts.step({ ...step, status: "running" });
      follow("running");
      let failure: RetryReason | undefined;
      const onRetry: OnRetry = ({ waiting, gaveUp }) => {
        failure = gaveUp;
        if (!gaveUp) parts.step({ ...step, status: "running", ...(waiting && { retry: waiting }) });
      };
      const fail = () => {
        parts.used.failedTools[name] = (parts.used.failedTools[name] ?? 0) + 1;
        const failed: Step = { ...step, status: "failed", ...(failure && { failure }) };
        parts.step(failed);
        follow("failed");
        if (name === "run_query") waiting.push({ turn, steps: [...followed, failed] });
        if (followed.length > 0) log.failedAgain = true;
      };
      const call = { agent, tool: name, input, startedAt: Date.now() };
      const observe = (result: { output?: Output; error?: string }) =>
        run.observe?.({ ...call, ...result, endedAt: Date.now() });
      let output: Output;
      try {
        // Only `ask_expert` starts model calls of its own, and it reports their retries here.
        output = await execute(
          input,
          name === "ask_expert" ? { ...(options as object), onRetry } : options,
        );
      } catch (error) {
        observe({ error: error instanceof Error ? error.message : String(error) });
        fail();
        throw error;
      }
      if (!output.error && (name === "run_query" || name === "read_document")) {
        const { columns, rows, truncated, text, notes = [] } = output;
        const content =
          name === "run_query"
            ? { kind: "query" as const, sql: input.sql, columns, rows, truncated }
            : { kind: "document" as const, document: input.name, text };
        const data = { id, agent, ...content, notes: notesForReader(notes) };
        parts.write({ type: "data-evidence", id, data });
      }
      observe({ output, error: output.error });
      if (output.error) fail();
      else {
        parts.step({ ...step, status: "done" });
        if (name === "run_query") log.gotResult = true;
        // Failures that no query of this step took: one new query can replace several.
        while (takeWaiting());
        follow("done");
      }
      return output;
    };
    return [name, { ...definition, execute: wrapped }];
  });
  return Object.fromEntries(entries) as ToolSet;
}
