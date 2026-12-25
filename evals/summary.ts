// The result table of one configuration, scored again from the stored traces.
import { CASES } from "./cases.ts";
import { type Result, score } from "./metrics/index.ts";
import type { Trace } from "./trace.ts";

const data = (results: Result[], metric: string) =>
  (results.find((result) => result.metric === metric)?.data ?? {}) as Record<string, never>;

export async function summarize(config: string, traces: Trace[]) {
  const rows: string[] = [];
  const notes: string[] = [];
  const failedGates = new Set<string>();
  const totals = { calls: 0, tokens: 0, ms: 0, cost: 0, queries: 0, invalidSql: 0, charts: 0 };
  let leaked = 0;

  for (const trace of traces) {
    const spec = CASES.find((candidate) => candidate.id === trace.caseId);
    if (!spec) continue;
    const results = await score(spec, trace);
    const failed = results.filter((result) => !result.passed);
    const gates = failed.filter(
      (result) => result.gate === "all" || (result.gate === "critical" && spec.critical),
    );
    for (const gate of gates) failedGates.add(`${spec.id}: ${gate.metric}`);
    const behaviour = data(results, "tool behaviour");
    const input = data(results, "tool input");
    const tokens = trace.models.reduce((n, call) => n + call.inputTokens + call.outputTokens, 0);
    totals.calls += trace.models.length;
    totals.tokens += tokens;
    totals.ms += trace.durationMs;
    totals.cost += trace.costUsd;
    totals.queries += input.queries ?? 0;
    totals.invalidSql += input.invalidSql ?? 0;
    totals.charts += behaviour.invalidCharts ?? 0;
    if (failed.some((result) => result.metric === "leaked tool calls")) leaked++;
    const experts = trace.tools
      .filter((call) => call.tool === "ask_expert")
      .map((call) => (call.input as { expert: string }).expert);
    rows.push(
      `| ${spec.id}${spec.critical ? " *" : ""} | ${trace.answered ? "yes" : "NO"} | ${
        gates.length ? `FAIL: ${gates.map((gate) => gate.metric).join(", ")}` : "pass"
      } | ${experts.join(", ")} | ${behaviour.expertsAtOnce ?? 0}/${experts.length} | ${
        trace.models.length
      } | ${tokens} | ${(trace.durationMs / 1000).toFixed(1)} | ${input.invalidSql ?? 0} | ${
        behaviour.invalidCharts ?? 0
      } |`,
    );
    for (const result of failed) notes.push(`- ${spec.id} / ${result.metric}: ${result.reason}`);
  }

  const markdown = `# ${config}

Runs: ${traces.length}. Gates failed: ${failedGates.size}. Runs with a tool call as text: ${leaked}.
Invalid SQL: ${totals.invalidSql} of ${totals.queries} queries. Invalid chart blocks: ${totals.charts}.
Model calls: ${totals.calls}. Tokens: ${totals.tokens}. Time: ${(totals.ms / 1000).toFixed(0)} s (includes waiting for the rate limit). Cost at list price: ${totals.cost.toFixed(4)} USD.

| Case (* critical) | Answered | Gates | Experts | At once | Calls | Tokens | Seconds | Bad SQL | Bad charts |
|---|---|---|---|---|---|---|---|---|---|
${rows.join("\n")}

## Findings (gates and advisory)

${notes.join("\n") || "None."}
`;
  return { markdown, failedGates: [...failedGates] };
}
