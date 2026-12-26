import { type OTLPSink, otlpTracing } from "agents/observability";
import { cloudflareTelemetry } from "agents/observability/ai";
import type { Role } from "../access.ts";

type Spans = Parameters<OTLPSink["ingest"]>[0]["resourceSpans"][number];

/** The exporter's own limit is 4 MB. Characters are counted, and a Turkish letter takes two bytes. */
const MAX_REQUEST_CHARACTERS = 2_000_000;

/**
 * Sends the runs of one question to Cloudflare's agent traces: agents, model calls, tools, tokens,
 * and times, with the question, the answer, the SQL, and the tool results, so that a wrong answer can
 * be explained. Only members of the Cloudflare account can read them. The system instructions and
 * tool definitions are left out: they are in this repository and would repeat in every model call.
 * The spans wait in memory and leave when the question is over, in one request unless they are very
 * large: one request per span would fill the 50 outside requests that Workers Free allows, and the
 * model calls fail then.
 */
export function createTracing(exporter: OTLPSink, runId: string, role: Role) {
  let requests: { spans: Spans[]; size: number }[] = [];
  const memory: OTLPSink = {
    async ingest(payload) {
      const size = JSON.stringify(payload).length;
      const last = requests.at(-1);
      if (last && last.size + size <= MAX_REQUEST_CHARACTERS) {
        last.spans.push(...payload.resourceSpans);
        last.size += size;
      } else requests.push({ spans: [...payload.resourceSpans], size });
      return new Response(null);
    },
  };
  const tracing = otlpTracing({ exporter: memory, systemInstructions: false, tools: false });
  const integrations = [cloudflareTelemetry({ tracing })];
  return {
    /** The settings of one agent. `runId` is also on the summary line of the question. */
    settings: (agent: string) => ({
      runtimeContext: { runId, role },
      telemetry: {
        functionId: agent,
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
        const batch = requests;
        requests = [];
        for (const { spans } of batch) {
          const response = await exporter.ingest({ resourceSpans: spans });
          if (!response.ok) warn(response.status);
        }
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
