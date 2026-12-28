import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/server/index.ts" with { type: "cf-worker" };

// Node runs this file, but the Worker's types cover it.
declare const process: { env: Record<string, string | undefined> };

export default defineConfig(({ mode }) => {
  // `--mode staging` is the test site of the `next` branch. It shares nothing with the submitted app.
  const worker = mode === "staging" ? "project-mirror-next" : "project-mirror";
  // Placeholder ids for local development only, because `cf d1 --local` accepts nothing but an id.
  // scripts/setup-local.ts uses the same ids; migrations live in migrations/<company|finance|app>/.
  // A release has no id, so it creates or finds the database by name. The deploy job in ci.yml sets
  // D1_IDS, because its token may not look databases up.
  const deployIds = process.env.D1_IDS?.split(" ");
  const database = (folder: string, n: number) => {
    const name = `${worker}-${folder}`;
    const id =
      mode === "development" ? `00000000-0000-4000-8000-00000000000${n}` : deployIds?.[n - 1];
    return bindings.d1({ name, ...(id && { id }) });
  };

  return {
    worker: {
      name: worker,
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
          worker,
          exportName: "AnswerRunner",
        }),
        COMPANY_DB: database("company", 1),
        FINANCE_DB: database("finance", 2),
        APP_DB: database("app", 3),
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
