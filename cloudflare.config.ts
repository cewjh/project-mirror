import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/server/index.ts" with { type: "cf-worker" };

export default defineConfig(({ mode }) => {
  // Placeholder ids for local development only, because `cf d1 --local` accepts nothing but an id.
  // A release has no id, so it creates or finds the database by name.
  // scripts/setup-local.ts uses the same ids; migrations live in migrations/<company|finance|app>/.
  const database = (name: string, n: number) =>
    bindings.d1({
      name,
      ...(mode === "development" && { id: `00000000-0000-4000-8000-00000000000${n}` }),
    });

  return {
    worker: {
      name: "project-mirror",
      entrypoint,
      compatibilityDate: "2026-12-17",
      assets: {
        notFoundHandling: "single-page-application",
        runWorkerFirst: ["/api/*"],
      },
      observability: { enabled: true },
      env: {
        COMPANY_DB: database("project-mirror-company", 1),
        FINANCE_DB: database("project-mirror-finance", 2),
        APP_DB: database("project-mirror-app", 3),
        // Values come from .dev.vars locally and from Cloudflare in production.
        GEMINI_API_KEY: bindings.secret(),
        ACCESS_CODE: bindings.secret(),
        SESSION_SECRET: bindings.secret(),
        // Production only: a local binding would make `cf dev` ask for a Cloudflare login.
        ...(mode !== "development" && { AI: bindings.ai() }),
      },
    },
  };
});
