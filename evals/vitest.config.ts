import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["evals/agents.eval.ts"],
    testTimeout: 0,
    disableConsoleIntercept: true,
  },
});
