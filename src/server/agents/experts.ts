import { isStepCount, ToolLoopAgent, type ToolSet } from "ai";
import type { Expert } from "../access.ts";
import { RUN_LIMITS, TOOL_CONCURRENCY } from "../config.ts";
import { createReadDocumentTool } from "../tools/read-document.ts";
import { createRunQueryTool } from "../tools/run-query.ts";
import type { AgentModel } from "./models.ts";
import { expertPrompt } from "./prompts.ts";
import { type Run, tracked } from "./run.ts";

/** Every agent of a question shares its budget, limits, and retry rule. */
export function createAgent(
  run: Run,
  name: string,
  model: AgentModel,
  instructions: string,
  tools: ToolSet,
) {
  return new ToolLoopAgent({
    model: run.budget.wrap(model.model),
    providerOptions: model.providerOptions,
    instructions,
    tools: tracked(run, name, tools),
    maxRetries: 1,
    stopWhen: isStepCount(RUN_LIMITS.agentSteps),
    toolCallConcurrency: TOOL_CONCURRENCY,
    prepareStep: run.budget.prepareStep(instructions),
    // The default prints the whole error, which can hold the question. One log line is written instead.
    onError: () => {},
    ...run.tracing?.settings(name),
  });
}

export function createExpert(run: Run, expert: Expert) {
  const tools: ToolSet = {};
  const query = createRunQueryTool(run.role, expert, run.databases);
  if (query) tools.run_query = query;
  const document = createReadDocumentTool(run.role, expert);
  if (document) tools.read_document = document;
  const instructions = expertPrompt(run.role, expert);
  return createAgent(run, expert, run.models.expert, instructions, tools);
}
