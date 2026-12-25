import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const workers = fileURLToPath(new URL("tests/helpers/cloudflare-workers.ts", import.meta.url));

export default defineConfig({
  resolve: { alias: { "cloudflare:workers": workers } },
  test: {
    include: ["tests/**/*.test.ts"],
    // Bundled, so that the alias reaches its imports.
    server: { deps: { inline: ["agents"] } },
  },
});
