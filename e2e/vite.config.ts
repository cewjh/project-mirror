// The dev server of the end-to-end tests. `envDir: false` loads no `.dev.vars` or `.env` file,
// so the server has no model key and no test can reach a model.
import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  envDir: false,
  plugins: [react(), cloudflare()],
});
