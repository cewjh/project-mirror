/// <reference types="vite/client" />
import { createGoogle } from "@ai-sdk/google";
import { createAI } from "agents/models/ai-sdk";
import type { wrapLanguageModel } from "ai";
import { FALLBACK_MODEL, LOCAL_CALLS_PER_MINUTE, MODEL_IDS, THINKING_LEVEL } from "../config.ts";
import { paced } from "./pace.ts";

export type Model = Parameters<typeof wrapLanguageModel>[0]["model"];
export type AgentModel = {
  id: string;
  model: Model;
  providerOptions?: { google: { thinkingConfig: { thinkingLevel: string } } };
};
export type Models = { orchestrator: AgentModel; expert: AgentModel };

/** Null without a key: then only recordings and the rule-based report answer. */
export function createModels(env: {
  GEMINI_API_KEY?: string;
  GEMINI_BASE_URL?: string;
}): Models | null {
  if (!env.GEMINI_API_KEY) return null;
  const google = createGoogle({
    apiKey: env.GEMINI_API_KEY,
    baseURL: env.GEMINI_BASE_URL || undefined,
  });
  const agentModel = (id: string): AgentModel => ({
    id,
    model: import.meta.env.DEV ? paced(id, google(id), LOCAL_CALLS_PER_MINUTE) : google(id),
    providerOptions: {
      google: { thinkingConfig: { thinkingLevel: THINKING_LEVEL[id] ?? "low" } },
    },
  });
  const mode = import.meta.env.DEV ? "local" : "production";
  return {
    orchestrator: agentModel(MODEL_IDS.orchestrator[mode]),
    expert: agentModel(MODEL_IDS.expert),
  };
}

/** Null without the Workers AI binding, which exists only in production. */
export function createFallbackModel(env: { AI?: Ai }): AgentModel | null {
  if (!env.AI) return null;
  // `reasoningEffort` does not turn Gemma's thinking off; the chat template does.
  const model = createAI({ binding: env.AI })(FALLBACK_MODEL, {
    chatTemplateKwargs: { enable_thinking: false },
  });
  return { id: FALLBACK_MODEL, model };
}
