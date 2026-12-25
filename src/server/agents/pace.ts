// Spreads model calls over time, so a key with a per-minute limit waits instead of failing.
import { wrapLanguageModel } from "ai";
import type { Model } from "./models.ts";

const WINDOW_MS = 61_000;
// Shared by all questions, because the limit belongs to the key and not to one question.
const startsByModel = new Map<string, number[]>();

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", stop);
      resolve();
    }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

export function paced(id: string, model: Model, callsPerMinute: number): Model {
  const takeTurn = async (signal?: AbortSignal) => {
    const starts = startsByModel.get(id) ?? [];
    const earlier = starts.at(-callsPerMinute);
    const start = Math.max(Date.now(), earlier === undefined ? 0 : earlier + WINDOW_MS);
    startsByModel.set(id, [...starts, start].slice(-callsPerMinute));
    if (start > Date.now()) await wait(start - Date.now(), signal);
  };
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      async wrapGenerate({ doGenerate, params }) {
        await takeTurn(params.abortSignal);
        return doGenerate();
      },
      async wrapStream({ doStream, params }) {
        await takeTurn(params.abortSignal);
        return doStream();
      },
    },
  });
}
