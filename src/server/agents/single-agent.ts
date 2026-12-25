// One agent with everything its role may see: the fallback model and the eval comparison.
import type { ToolSet } from "ai";
import { createReadDocumentTool } from "../tools/read-document.ts";
import { createRunQueryTool } from "../tools/run-query.ts";
import { createShowChartTool } from "../tools/show-chart.ts";
import { createAgent } from "./experts.ts";
import type { AgentModel } from "./models.ts";
import { singleAgentPrompt } from "./prompts.ts";
import { type Run, tracked } from "./run.ts";

export function createSingleAgent(run: Run, model: AgentModel) {
  const tools: ToolSet = { show_chart: createShowChartTool((block) => run.parts.chart(block)) };
  const query = createRunQueryTool(run.role, "single_agent", run.databases);
  if (query) tools.run_query = query;
  const document = createReadDocumentTool(run.role, "single_agent");
  if (document) tools.read_document = document;
  const instructions = singleAgentPrompt(run.role);
  return createAgent(run, model, instructions, tracked(run, "single_agent", tools));
}
