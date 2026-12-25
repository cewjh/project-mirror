import { tool } from "ai";
import { z } from "zod";
import { type Chart, chartSchema } from "../../shared/chart.ts";
import { purpose } from "./run-query.ts";

export function createShowChartTool(show: (block: Chart) => void) {
  return tool({
    description: "Shows one chart block to the user, above the answer.",
    inputSchema: z.object({ purpose, block: chartSchema }),
    execute: async ({ block }) => {
      show(block);
      return { ok: true };
    },
  });
}
