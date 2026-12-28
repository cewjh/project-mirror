/// <reference types="vite/client" />
import { createGoogle } from "@ai-sdk/google";
import type { wrapLanguageModel } from "ai";
import { FREE_KEY_CALLS_PER_MINUTE, MODEL_IDS, THINKING_LEVEL } from "../config.ts";
import { paced } from "./pace.ts";
import { retryableStream } from "./retryable-stream.ts";

export type Model = Parameters<typeof wrapLanguageModel>[0]["model"];
export type AgentModel = {
  id: string;
  model: Model;
  providerOptions?: { google: { thinkingConfig: { thinkingLevel: string } } };
};
export type Models = { orchestrator: AgentModel; expert: AgentModel };

/** A local run and the test site of the `next` branch use a free key: cheaper model, paced calls. */
const FREE_KEY = import.meta.env.DEV || import.meta.env.MODE === "staging";

/** Null without a key: then only the rule-based answers work. */
export function createModels(env: {
  GEMINI_API_KEY?: string;
  GEMINI_BASE_URL?: string;
}): Models | null {
  if (!env.GEMINI_API_KEY) return null;
  const google = createGoogle({
    apiKey: env.GEMINI_API_KEY,
    baseURL: env.GEMINI_BASE_URL || undefined,
  });
  const create = (id: string) => {
    const model = retryableStream(google(id));
    return FREE_KEY ? paced(id, model, FREE_KEY_CALLS_PER_MINUTE) : model;
  };
  const agentModel = (id: string): AgentModel => ({
    id,
    model: create(id),
    providerOptions: {
      google: { thinkingConfig: { thinkingLevel: THINKING_LEVEL[id] ?? "low" } },
    },
  });
  const mode = FREE_KEY ? "local" : "production";
  return {
    orchestrator: agentModel(MODEL_IDS.orchestrator[mode]),
    expert: agentModel(MODEL_IDS.expert),
  };
}
