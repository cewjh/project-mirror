import { type OTLPSink, otlpTracing } from "agents/observability";
import { cloudflareTelemetry } from "agents/observability/ai";
import type { Role } from "../access.ts";

/**
 * Sends the runs of one question to Cloudflare's agent traces: agents, model calls, tools, tokens,
 * and times. Content stays out twice, in the AI SDK and in the exporter, because both record it by
 * default. The spans wait in memory and leave in one request when the question is over: one request
 * per span would fill the 50 outside requests that Workers Free allows, and the model calls fail
 * then.
 */
export function createTracing(exporter: OTLPSink, runId: string, role: Role) {
  const resourceSpans: Parameters<OTLPSink["ingest"]>[0]["resourceSpans"][number][] = [];
  const memory: OTLPSink = {
    async ingest(payload) {
      resourceSpans.push(...payload.resourceSpans);
      return new Response(null);
    },
  };
  const tracing = otlpTracing({ exporter: memory, content: false });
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
    /**
     * Sends what the question has recorded. Never rejects, so nobody has to wait for it: the Durable
     * Object stays alive while the request is open. A failed export is only a warning in the log.
     */
    async send() {
      try {
        await tracing.flush();
        const batch = resourceSpans.splice(0);
        if (batch.length === 0) return;
        const response = await exporter.ingest({ resourceSpans: batch });
        if (!response.ok) warn(response.status);
      } catch (error) {
        warn(error instanceof Error ? error.name : "Error");
      }
    },
  };
}

/** The status or name only: a message can quote the content. */
const warn = (error: number | string) =>
  console.warn(JSON.stringify({ level: "warn", message: "export_failed", error }));

export type Tracing = ReturnType<typeof createTracing>;
