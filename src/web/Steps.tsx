import type { Step } from "../shared/ask.ts";
import { agentName, failureText, isRecovered, retryText, stepSummary } from "./lib/answer.ts";

const Tick = () => (
  <svg width="20" height="16" viewBox="0 0 20 16" aria-hidden="true" className="tick">
    <path d="M4 8.5l4 4 8-9" />
  </svg>
);

/** The mark of a failed step. Only a failure that may leave a gap in the answer is a warning. */
const failureMark = (step: Step) => (isRecovered(step) ? "↻" : step.continued ? "–" : "×");

function List({ steps, running = false }: { steps: Step[]; running?: boolean }) {
  return (
    <ol className="steps">
      {steps.map((step) => (
        <li key={step.id}>
          {step.status === "running" && <span className="dot" />}
          {step.status === "done" && <Tick />}
          {step.status === "failed" && (
            <span
              className={failureMark(step) === "×" ? "cross-mark" : "retry-mark"}
              aria-hidden="true"
            >
              {failureMark(step)}
            </span>
          )}
          <span>
            <b>{agentName(step.agent)}</b>
            <br />
            {step.purpose}
            {step.status === "running" && <span className="hidden"> (sürüyor)</span>}
            {running && step.status === "running" && step.retry && (
              <span className="after small">{retryText(step.retry)}</span>
            )}
            {step.status === "failed" && (
              <span className={failureMark(step) === "×" ? "after breach" : "after small"}>
                {failureText(step, running)}
              </span>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Live list while the answer is prepared, one line that reopens afterwards. */
export function Steps({ steps, running }: { steps: Step[]; running: boolean }) {
  if (steps.length === 0) return null;
  if (running) return <List steps={steps} running />;
  return (
    <details className="sum">
      <summary className="fold">{stepSummary(steps)}</summary>
      <List steps={steps} />
    </details>
  );
}
