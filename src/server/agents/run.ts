// What the agents of one question share, and the live parts their tool calls write.
import type { ToolSet, UIMessageStreamWriter } from "ai";
import type { AskMessage, Step } from "../../shared/ask.ts";
import type { Chart } from "../../shared/chart.ts";
import type { DatabaseName, Role } from "../access.ts";
import type { Models } from "./models.ts";
import type { RunBudget } from "./run-budget.ts";

type DataPart = Extract<
  Parameters<UIMessageStreamWriter<AskMessage>["write"]>[0],
  { type: `data-${string}` }
>;

export type Run = {
  role: Role;
  databases: Record<DatabaseName, D1Database>;
  models: Models;
  budget: RunBudget;
  parts: Parts;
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
 * Writes data parts and remembers the latest of each, to repeat them under a new attempt. The
 * browser updates a part with a known id in place, so `prefix` keeps a later run's ids apart.
 */
export function createParts(write: (part: DataPart) => void, prefix = "") {
  const latest = new Map<string, DataPart>();
  const used = { tools: {} as Record<string, number>, experts: new Set<string>() };
  let open = true;
  let count = 0;
  const send = (part: DataPart) => {
    const id = `${prefix}${part.id}`;
    const data = "id" in part.data ? { ...part.data, id } : part.data;
    write({ ...part, id, data } as DataPart);
  };
  return {
    used,
    nextId: () => `step-${++count}`,
    write(part: DataPart) {
      if (!open) return;
      latest.set(`${part.type}:${part.id}`, part);
      send(part);
    },
    replay() {
      for (const part of latest.values()) send(part);
    },
    /** After a failed run, late tool calls must not reach the next attempt. */
    close() {
      open = false;
    },
    step(data: Step) {
      this.write({ type: "data-step", id: data.id, data });
    },
    chart(data: Chart) {
      const id = `chart-${++count}`;
      this.write({ type: "data-chart", id, data });
    },
  };
}

export type Parts = ReturnType<typeof createParts>;

type Input = { purpose: string; sql?: string; name?: string; expert?: string };
type Output = { error?: string; rows?: unknown[]; notes?: string[] };

/** Adds the live step, and the evidence of a query or document, to every call of these tools. */
export function tracked(run: Run, agent: string, tools: ToolSet): ToolSet {
  const entries = Object.entries(tools).map(([name, definition]) => {
    const execute = definition.execute as (input: Input, options: unknown) => Promise<Output>;
    const wrapped = async (input: Input, options: unknown) => {
      const { parts } = run;
      const id = parts.nextId();
      const step = { id, agent, purpose: input.purpose };
      parts.used.tools[name] = (parts.used.tools[name] ?? 0) + 1;
      if (name === "ask_expert" && input.expert) parts.used.experts.add(input.expert);
      parts.step({ ...step, status: "running" });
      const call = { agent, tool: name, input, startedAt: Date.now() };
      const observe = (result: { output?: Output; error?: string }) =>
        run.observe?.({ ...call, ...result, endedAt: Date.now() });
      let output: Output;
      try {
        output = await execute(input, options);
      } catch (error) {
        observe({ error: error instanceof Error ? error.message : String(error) });
        parts.step({ ...step, status: "failed" });
        throw error;
      }
      if (!output.error && (name === "run_query" || name === "read_document")) {
        const query = name === "run_query";
        parts.write({
          type: "data-evidence",
          id,
          data: {
            id,
            agent,
            kind: query ? "query" : "document",
            ...(query ? { sql: input.sql } : { document: input.name }),
            rowCount: query ? (output.rows?.length ?? 0) : 1,
            notes: output.notes ?? [],
          },
        });
      }
      observe({ output, error: output.error });
      parts.step({ ...step, status: output.error ? "failed" : "done" });
      return output;
    };
    return [name, { ...definition, execute: wrapped }];
  });
  return Object.fromEntries(entries) as ToolSet;
}
