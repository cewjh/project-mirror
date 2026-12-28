import type { ModelMessage, ToolSet } from "ai";
import { expertsFor, hiddenFrom } from "../access.ts";
import { STREAM_RETRIES } from "../config.ts";
import { createAskExpertTool } from "../tools/ask-expert.ts";
import { createReadDocumentTool } from "../tools/read-document.ts";
import { createReportHiddenDataTool } from "../tools/report-hidden-data.ts";
import { createShowChartTool } from "../tools/show-chart.ts";
import { createAgent, runExpert } from "./experts.ts";
import { orchestratorPrompt } from "./prompts.ts";
import type { Run } from "./run.ts";
import type { OnRetry } from "./run-budget.ts";

function createOrchestrator(run: Run, onCall: () => void, onRetry: OnRetry) {
  const ask = createAskExpertTool(expertsFor(run.role), (expert, question, onRetry) =>
    runExpert(run, expert, question, onRetry),
  );
  const tools: ToolSet = {
    ask_expert: ask,
    show_chart: createShowChartTool((block) => run.parts.chart(block)),
  };
  const document = createReadDocumentTool(run.role, "orchestrator");
  if (document) tools.read_document = document;
  const report = createReportHiddenDataTool(hiddenFrom(run.role), (note) => run.parts.hidden(note));
  if (report) tools.report_hidden_data = report;
  const instructions = orchestratorPrompt(run.role);
  // Settings of `streamText` that the agent passes on; its type does not list them all yet (ai 7.1.20).
  const streaming = {
    streamRetries: STREAM_RETRIES,
    onLanguageModelCallStart: onCall,
    // Called for every broken stream, also for one that is retried.
    onError: ({ error }: { error: unknown }) => run.budget.note(error, "stream:"),
  };
  return createAgent(run, "orchestrator", run.models.orchestrator, instructions, tools, {
    streaming,
    onRetry,
  });
}

type AnswerText = {
  start(id: string): void;
  delta(id: string, text: string): void;
  end(id: string): void;
};

/** Tools that only add to the screen, so an answer written before them stays the answer. */
const SCREEN_TOOLS = ["show_chart", "report_hidden_data"];

/** Parts that a step's output can begin with, or that end it. */
const STEP_OUTPUT = ["text-start", "tool-input-start", "tool-call", "finish-step"];

/** A step's text is held back this long, so a short remark before a tool call is never sent. */
const HOLDBACK_CHARACTERS = 200;

/**
 * Runs the orchestrator and writes its answer while it arrives. Only the final text is the answer:
 * if a tool call follows text that was already sent, the next text replaces it in the browser. The
 * same happens when a text breaks halfway: the SDK runs that step again (`streamRetries`).
 * False when the model failed or gave no answer.
 */
export async function streamAnswer(
  run: Run,
  messages: ModelMessage[],
  answer: AnswerText,
): Promise<boolean> {
  let attempt = 0; // model calls so far, retries included
  let broken = false; // the current text broke off and is not replaced yet
  let worksAgain = false;
  const orchestrator = createOrchestrator(
    run,
    () => {
      attempt++;
    },
    // Without a retry left the whole attempt ends, so only the waiting is shown.
    ({ waiting }) => {
      worksAgain = !waiting;
      if (!waiting) return;
      if (waiting.reason === "interrupted") broken = true;
      run.parts.retry(waiting, broken);
    },
  );
  const result = await orchestrator.stream({
    messages,
    abortSignal: run.budget.signal,
  });

  let texts = 0;
  let sent = ""; // the last text sent, which is the one the browser shows
  let text = ""; // text of the current step
  let openId: string | null = null;
  let tools: string[] = []; // tool calls of the current step
  let beforeChart = ""; // text of a step that only drew charts or notes
  let finished = false;
  let textAttempt = 0; // the model call that the current text comes from
  let ending = "no-step:"; // how the last step ended, for the log

  const send = (delta: string) => {
    if (!openId) {
      sent = "";
      openId = `answer-${++texts}`;
      answer.start(openId);
    }
    answer.delta(openId, delta);
    sent += delta;
  };
  const close = () => {
    if (openId) answer.end(openId);
    openId = null;
  };

  for await (const part of result.stream) {
    if (part.type === "error" || part.type === "abort") {
      if (part.type === "abort") run.budget.note(undefined, "abort:");
      close();
      return false;
    }
    if (STEP_OUTPUT.includes(part.type)) {
      // A new call in the same step: the text so far broke off.
      if (text && attempt !== textAttempt) {
        const wasSent = openId !== null;
        close();
        text = "";
        // An empty text takes the broken one off the screen.
        if (wasSent) {
          send("");
          close();
        }
      }
      // Only now: earlier, the browser would show the broken text again.
      if (worksAgain) {
        run.parts.retry(null);
        worksAgain = false;
        broken = false;
      }
    }
    if (part.type === "start-step") {
      text = "";
      tools = [];
      finished = false;
    } else if (part.type === "text-start") {
      textAttempt = attempt;
    } else if (part.type === "text-delta") {
      text += part.text;
      if (openId) send(part.text);
      else if (tools.length === 0 && text.trim().length >= HOLDBACK_CHARACTERS) send(text);
    } else if (part.type === "tool-input-start") {
      tools.push(part.toolName);
    } else if (part.type === "tool-call") {
      tools.push(part.toolName);
    } else if (part.type === "finish-step") {
      ending = `${tools.length ? "tools" : "text"}-${part.finishReason}:`;
      if (tools.length === 0) {
        if (text.trim() && !openId) send(text);
        finished = text.trim() !== "" && !["error", "content-filter"].includes(part.finishReason);
      } else {
        // A model may write the answer and then draw: kept in case nothing else follows.
        const onlyCharts = tools.every((name) => SCREEN_TOOLS.includes(name));
        beforeChart = onlyCharts && text.trim() ? text : "";
      }
      close();
    }
  }

  if (finished) return true;
  if (!beforeChart) {
    run.budget.note(undefined, ending);
    return false;
  }
  // The last step was empty after a chart: the text before the chart is the answer.
  if (sent !== beforeChart) {
    send(beforeChart);
    close();
  }
  return true;
}
