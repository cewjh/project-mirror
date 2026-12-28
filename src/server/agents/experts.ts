import { isStepCount, ToolLoopAgent, type ToolSet } from "ai";
import type { Expert } from "../access.ts";
import { MAX_RETRIES, RUN_LIMITS, TOOL_CONCURRENCY } from "../config.ts";
import { createReadDocumentTool } from "../tools/read-document.ts";
import { createRunQueryTool } from "../tools/run-query.ts";
import type { AgentModel } from "./models.ts";
import { expertPrompt } from "./prompts.ts";
import { createQueryLog, markContinued, type QueryLog, type Run, tracked } from "./run.ts";
import type { OnRetry } from "./run-budget.ts";

/** Every agent of a question shares its budget, limits, and retry rule. */
export function createAgent(
  run: Run,
  name: string,
  model: AgentModel,
  instructions: string,
  tools: ToolSet,
  {
    log = createQueryLog(),
    streaming = {},
    onRetry,
  }: { log?: QueryLog; streaming?: object; onRetry?: OnRetry } = {},
) {
  return new ToolLoopAgent({
    model: run.budget.wrap(model.model, onRetry),
    providerOptions: model.providerOptions,
    instructions,
    tools: tracked(run, name, tools, log),
    maxRetries: MAX_RETRIES,
    stopWhen: isStepCount(RUN_LIMITS.agentSteps),
    toolCallConcurrency: TOOL_CONCURRENCY,
    prepareStep: run.budget.prepareStep(instructions),
    // The default prints the whole error, which can hold the question. One log line is written instead.
    onError: () => {},
    ...run.tracing?.settings(name),
    ...streaming,
  });
}

/** Runs one expert on one question and returns its answer. */
export async function runExpert(run: Run, expert: Expert, question: string, onRetry?: OnRetry) {
  const tools: ToolSet = {};
  const query = createRunQueryTool(run.role, expert, run.databases);
  if (query) tools.run_query = query;
  const document = createReadDocumentTool(run.role, expert);
  if (document) tools.read_document = document;
  const instructions = expertPrompt(run.role, expert);
  const log = createQueryLog();
  const agent = createAgent(run, expert, run.models.expert, instructions, tools, {
    log,
    onRetry,
  });
  const { text } = await agent.generate({ prompt: question, abortSignal: run.budget.signal });
  if (text.trim()) markContinued(run.parts, log);
  return text;
}
