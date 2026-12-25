// Builds the seeds and applies all migrations to the local D1 that `cf dev` uses.
// Needs no Cloudflare login or network. Applied migrations are skipped on the next run.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { writeSeeds } from "./build-seed.ts";

const root = join(import.meta.dirname, "..");

// The local database ids set in cloudflare.config.ts.
const databases = {
  company: "00000000-0000-4000-8000-000000000001",
  finance: "00000000-0000-4000-8000-000000000002",
  app: "00000000-0000-4000-8000-000000000003",
};

try {
  writeSeeds(root);
  for (const [folder, database] of Object.entries(databases)) {
    // --local is mandatory: without it cf changes the remote database.
    const args = [
      "d1",
      "migrations",
      "apply",
      database,
      "--local",
      "--dir",
      `migrations/${folder}`,
    ];
    execFileSync(process.execPath, [join(root, "node_modules/cf/bin/cf"), ...args], {
      cwd: root,
      stdio: ["ignore", "inherit", "inherit"],
    });
  }
} catch (error) {
  console.error(`Local setup failed: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
