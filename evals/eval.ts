// `pnpm eval [options]`: turns options into settings for agents.eval.ts.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  args: process.argv.slice(2).filter((argument) => argument !== "--"),
  options: {
    ids: { type: "string" },
    critical: { type: "boolean" },
    repeats: { type: "string" },
    thinking: { type: "string" },
    mode: { type: "string" },
    parallel: { type: "string" },
    label: { type: "string" },
    fresh: { type: "boolean" },
    "dry-run": { type: "boolean" },
  },
});

const env: NodeJS.ProcessEnv = { ...process.env };
for (const [name, value] of Object.entries(values)) {
  const key = `EVAL_${name.replace("-", "_").toUpperCase()}`;
  env[key] = value === true ? "1" : String(value);
}

const root = join(import.meta.dirname, "..");
if (!values["dry-run"]) {
  // A key already set, even to nothing, wins over the local file.
  if (env.GEMINI_API_KEY === undefined) {
    try {
      process.loadEnvFile(join(root, ".dev.vars"));
      env.GEMINI_API_KEY = process.env.GEMINI_API_KEY;
      env.GEMINI_BASE_URL = process.env.GEMINI_BASE_URL;
    } catch {
      // No local file.
    }
  }
  if (!env.GEMINI_API_KEY) {
    console.error(
      "GEMINI_API_KEY is missing. Put it in .dev.vars or the environment, or use --dry-run.",
    );
    process.exit(1);
  }
}

const vitest = dirname(createRequire(import.meta.url).resolve("vitest/package.json"));
const config = join(import.meta.dirname, "vitest.config.ts");
const child = spawnSync(process.execPath, [join(vitest, "vitest.mjs"), "run", "-c", config], {
  cwd: root,
  env,
  stdio: "inherit",
});
process.exit(child.status ?? 1);
