import { tool } from "ai";
import { z } from "zod";
import type { Expert } from "../access.ts";
import { purpose } from "./run-query.ts";

/** A failing expert becomes a readable result, so the others and the answer go on. */
export function createAskExpertTool(
  allowed: Expert[],
  ask: (expert: Expert, question: string) => Promise<string>,
) {
  return tool({
    description:
      "Asks one department expert. The expert sees only your question, so make it complete.",
    inputSchema: z.object({
      expert: z.enum(allowed as [Expert, ...Expert[]]),
      question: z.string().min(1),
      purpose,
    }),
    execute: async ({ expert, question }) => {
      const failed = { error: `The ${expert} expert could not answer. This view is missing.` };
      if (!allowed.includes(expert)) return failed;
      try {
        const answer = (await ask(expert, question)).trim();
        return answer ? { expert, answer } : failed;
      } catch {
        return failed;
      }
    },
  });
}
