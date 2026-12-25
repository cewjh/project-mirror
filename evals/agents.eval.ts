// Runs the cases against a model. Started by `pnpm eval` (evals/eval.ts), never by the tests.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createModels } from "../src/server/agents/models.ts";
import { CASES } from "./cases.ts";
import { dryRunModels } from "./mock.ts";
import { isFinished, runCase } from "./run-case.ts";
import { summarize } from "./summary.ts";
import type { Trace } from "./trace.ts";

const env = process.env;
const dryRun = env.EVAL_DRY_RUN === "1";
const mode = env.EVAL_MODE === "single-agent" ? "single-agent" : "team";
const thinking = env.EVAL_THINKING || "low";
const repeats = Number(env.EVAL_REPEATS) || 1;
const parallel = Number(env.EVAL_PARALLEL) || 1;
const ids = env.EVAL_IDS?.split(",").filter(Boolean);
const config = [dryRun ? "dry-run" : "", mode, thinking, env.EVAL_LABEL].filter(Boolean).join("-");
const directory = join(import.meta.dirname, "results", config);

const write = (text: string) => process.stdout.write(`${text}\n`);

test(`eval ${config}`, async () => {
  const models = dryRun ? dryRunModels() : createModels({ ...env });
  if (!models) throw new Error("GEMINI_API_KEY is missing");
  const selected = CASES.filter(
    (spec) => (!ids || ids.includes(spec.id)) && (env.EVAL_CRITICAL !== "1" || spec.critical),
  );
  mkdirSync(directory, { recursive: true });

  const queue = selected.flatMap((spec) =>
    Array.from({ length: repeats }, (_, run) => ({
      spec,
      file: join(directory, `${spec.id}.${run + 1}.json`),
    })),
  );
  // Only the selected runs are redone; other finished traces stay.
  if (env.EVAL_FRESH === "1") for (const job of queue) rmSync(job.file, { force: true });
  const pending = queue.filter((job) => !existsSync(job.file));
  write(
    `${config}: ${pending.length} runs to do, ${queue.length - pending.length} already finished.`,
  );

  let stopped = false;
  const worker = async () => {
    for (let job = pending.shift(); job && !stopped; job = pending.shift()) {
      const trace = await runCase(job.spec, { models, mode, thinking, config });
      if (trace.quota === "daily") stopped = true;
      if (isFinished(trace)) writeFileSync(job.file, `${JSON.stringify(trace, null, 2)}\n`);
      write(
        `  ${job.spec.id}: ${isFinished(trace) ? (trace.answered ? "answered" : "no answer") : "not saved (provider limit or error)"}, ${trace.models.length} calls, ${(trace.durationMs / 1000).toFixed(1)} s`,
      );
    }
  };
  await Promise.all(Array.from({ length: parallel }, worker));

  const traces = readdirSync(directory)
    .filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(join(directory, name), "utf8")) as Trace);
  const { markdown, failedGates } = await summarize(config, traces);
  writeFileSync(join(directory, "summary.md"), markdown);
  write(`\n${markdown}\nWritten to ${join(directory, "summary.md")}`);
  if (stopped) {
    write(
      "\nStopped: the daily quota of the Gemini key is used up. Run the same command tomorrow; finished runs are kept.",
    );
  }
  // A run that was not saved is no pass.
  const missing = queue.filter((job) => !existsSync(job.file)).map((job) => job.file);
  expect(missing).toEqual([]);
  // A dry run has a scripted model, so its gates say nothing.
  if (!dryRun) expect(failedGates).toEqual([]);
});
