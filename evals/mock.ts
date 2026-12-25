// A scripted model for --dry-run: it shows that the harness works, and says nothing about quality.
import type { Models } from "../src/server/agents/models.ts";
import { mockModels, query, resultsOf, toolNames } from "../tests/helpers/model.ts";

const SQL = "SELECT SUM(sales) AS sales FROM sales_monthly WHERE month = '2026-11'";

export function dryRunModels(): Models {
  return mockModels(
    (options) =>
      resultsOf(options).length === 0 && toolNames(options).includes("ask_expert")
        ? {
            calls: [
              ["ask_expert", { expert: "sales", question: "Kasım satışı?", purpose: "Soruyor" }],
            ],
          }
        : { text: "Kasım'da 1.198 satış oldu (deneme yanıtı)." },
    (options) =>
      resultsOf(options).length === 0 ? { calls: [query(SQL)] } : { text: "Satış: 1.198" },
  ).settings;
}
