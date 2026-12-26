import { tool } from "ai";
import { z } from "zod";
import type { HiddenData } from "../../shared/ask.ts";
import type { Restricted } from "../access.ts";
import { purpose } from "./run-query.ts";

/** The names the model sees. The name of a hidden document never reaches it. */
export const AREAS: Record<Restricted, HiddenData["area"]> = {
  finance: "finance",
  meeting_notes: "management_meetings",
};

/** Returns null when nothing is hidden from this role. The tool reads no data. */
export function createReportHiddenDataTool(hidden: Restricted[], show: (note: HiddenData) => void) {
  const [first, ...rest] = hidden.map((name) => AREAS[name]);
  if (!first) return null;
  return tool({
    description:
      "Tells the user, right below the headline of the answer, which data they may not see and what could not be checked because of it.",
    inputSchema: z.object({
      area: z.enum([first, ...rest]),
      unchecked: z
        .string()
        .min(1)
        .max(120)
        .describe(
          "Turkish noun phrase, without a sentence or a figure: what this question needed from the hidden data, for example 'nakit ve kârlılık'",
        ),
      purpose,
    }),
    execute: async ({ area, unchecked }) => {
      show({ area, unchecked });
      return { ok: true };
    },
  });
}
