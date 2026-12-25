import { type OTLPSink, otlpTracing } from "agents/observability";
import { cloudflareTelemetry } from "agents/observability/ai";
import type { Role } from "../access.ts";

/**
 * Sends the runs of one question to Cloudflare's agent traces: agents, model calls, tools, tokens,
 * and times. Content stays out twice, in the AI SDK and in the exporter, because both record it by
 * default. Ended spans are sent in the background: the answer does not wait, and the Durable Object
 * stays alive while a request is open. A failed export is only a warning in the log.
 */
export function createTracing(exporter: OTLPSink, runId: string, role: Role) {
  const tracing = otlpTracing({ exporter, content: false });
  const integrations = [cloudflareTelemetry({ tracing })];
  return {
    /** The settings of one agent. `runId` is also on the summary line of the question. */
    settings: (agent: string) => ({
      runtimeContext: { runId, role },
      telemetry: {
        functionId: agent,
        recordInputs: false,
        recordOutputs: false,
        includeRuntimeContext: { runId: true, role: true } as const,
        integrations,
      },
    }),
    /** For the tests: resolves once every ended span is sent or dropped. */
    flush: () => tracing.flush(),
  };
}

export type Tracing = ReturnType<typeof createTracing>;
