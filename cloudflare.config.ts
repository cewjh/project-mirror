import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/server/index.ts" with { type: "cf-worker" };

// Node runs this file, but the Worker's types cover it.
declare const process: { env: Record<string, string | undefined> };

export default defineConfig(({ mode }) => {
  // Placeholder ids for local development only, because `cf d1 --local` accepts nothing but an id.
  // scripts/setup-local.ts uses the same ids; migrations live in migrations/<company|finance|app>/.
  // A release has no id, so it creates or finds the database by name. The deploy job in ci.yml sets
  // D1_IDS, because its token may not look databases up.
  const deployIds = process.env.D1_IDS?.split(" ");
  const database = (name: string, n: number) => {
    const id =
      mode === "development" ? `00000000-0000-4000-8000-00000000000${n}` : deployIds?.[n - 1];
    return bindings.d1({ name, ...(id && { id }) });
  };

  return {
    worker: {
      name: "project-mirror",
      entrypoint,
      compatibilityDate: "2026-12-17",
      assets: {
        notFoundHandling: "single-page-application",
        runWorkerFirst: ["/api/*"],
      },
      // Logs only. Workers traces would record the SQL of every query.
      observability: { enabled: true, issues: { enabled: true } },
      exports: { AnswerRunner: exports.durableObject({ storage: "sqlite" }) },
      env: {
        ANSWER_RUNNER: bindings.durableObject({
          worker: "project-mirror",
          exportName: "AnswerRunner",
        }),
        COMPANY_DB: database("project-mirror-company", 1),
        FINANCE_DB: database("project-mirror-finance", 2),
        APP_DB: database("project-mirror-app", 3),
        // Values come from .dev.vars locally and from Cloudflare in production.
        GEMINI_API_KEY: bindings.secret(),
        ACCESS_CODE: bindings.secret(),
        SESSION_SECRET: bindings.secret(),
        // Production only: a local binding would make `cf dev` ask for a Cloudflare login.
        ...(mode !== "development" && { OTLP: bindings.otlp() }),
      },
    },
  };
});
