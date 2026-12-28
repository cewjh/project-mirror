// Releases from the owner's computer: checks, databases, remote migrations, deploy, smoke test.
// This is the only place that changes the remote databases. Safe to run again after any failure.
//   pnpm run release            first and later releases
//   pnpm run release --staging  the test site of the `next` branch: own Worker, databases, secrets
//   --dry-run                   prints the steps and changes nothing remote
import { execSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeSeeds } from "./build-seed.ts";

const root = join(import.meta.dirname, "..");
/** The names match cloudflare.config.ts. The secrets files are git-ignored; only names are read. */
const TARGETS = {
  production: { worker: "project-mirror", secretsFile: ".env.production", flags: [] },
  staging: {
    worker: "project-mirror-next",
    secretsFile: ".env.staging",
    flags: ["--mode", "staging"],
  },
};
type Target = (typeof TARGETS)[keyof typeof TARGETS];
const SECRETS = ["GEMINI_API_KEY", "ACCESS_CODE", "SESSION_SECRET"];
const DATABASES = ["company", "finance", "app"];

export type Io = {
  /** `shown` leaves the terminal to the command, so that it can ask the owner to confirm. */
  run(command: string[], output: "captured" | "shown" | "both"): Promise<Result>;
  fetch(url: string): Promise<{ status: number }>;
  /** Whether each name in the secrets file has a value; null when there is no such file. */
  secretNames(file: string): Record<string, boolean> | null;
  /** The checked out git branch. */
  branch(): string;
  writeSeeds(): void;
  log(line: string): void;
};
type Result = { ok: boolean; output: string };

/** The names in a dotenv file and whether each has a value. Values are never returned. */
export function namesIn(dotenv: string): Record<string, boolean> {
  const lines = dotenv.matchAll(
    /^[ \t]*(?:export[ \t]+)?([A-Z_][A-Z0-9_]*)[ \t]*=[ \t]*(.*?)\s*$/gm,
  );
  return Object.fromEntries(
    [...lines].map(([, name, value]) => [name, !/^(""|''|)\s*(#.*)?$/.test(value ?? "")]),
  );
}

const howToSetSecrets = (missing: string[], { worker, secretsFile }: Target) =>
  `Missing secrets: ${missing.join(", ")}.
First release: create ${secretsFile} (git-ignored) in an editor, one NAME=value line per secret; escape a $ as \\$.
Later changes, once the Worker exists, one command per secret (the input is hidden):
${missing.map((name) => `  pnpm exec cf workers secrets update ${name} --worker ${worker} --type secret_text`).join("\n")}`;

export async function release(
  { dryRun, staging = false }: { dryRun: boolean; staging?: boolean },
  io: Io,
): Promise<void> {
  const target: Target = staging ? TARGETS.staging : TARGETS.production;
  const { worker, secretsFile, flags } = target;
  // Another branch would overwrite the submitted app and its databases.
  if (!dryRun && !staging && io.branch() !== "main") {
    throw new Error("Production is released from main only. For the test site add --staging.");
  }

  const exec: Io["run"] = async (command, output) => {
    io.log(`${dryRun ? "would run" : "$"} ${command.join(" ")}`);
    if (dryRun) return { ok: true, output: "" };
    return io.run(command, output);
  };
  const must = async (command: string[], output: Parameters<Io["run"]>[1], hint: string) => {
    const result = await exec(command, output);
    if (!result.ok) throw new Error(`\`${command.join(" ")}\` failed. ${hint}`);
    return result.output;
  };

  // Ask early for what only the owner can provide: a login and the secrets.
  const listed = await must(
    ["cf", "d1", "list", "--name", worker],
    "captured",
    "Are you signed in? Run `pnpm exec cf auth login` and try again.",
  );
  const found: { name: string; uuid: string }[] = dryRun ? [] : JSON.parse(listed);

  const inFile = io.secretNames(secretsFile);
  // The whole file is uploaded, so an empty line could erase a value that Cloudflare already has.
  const empty = Object.keys(inFile ?? {}).filter((name) => !inFile?.[name]);
  if (empty.length > 0) {
    throw new Error(
      `${secretsFile} has no value for ${empty.join(", ")}. Fill or delete the line.`,
    );
  }
  let missing = SECRETS.filter((name) => !inFile?.[name]);
  if (missing.length > 0) {
    // Fails when the Worker does not exist yet, which leaves all of them missing.
    const deployed = await exec(
      ["cf", "workers", "secrets", "list", "--worker", worker],
      "captured",
    );
    if (deployed.ok && !dryRun) {
      const names = (JSON.parse(deployed.output) as { name: string }[]).map(
        (secret) => secret.name,
      );
      missing = missing.filter((name) => !names.includes(name));
    }
  }
  if (dryRun) {
    io.log(
      `${secretsFile}: ${inFile ? `has ${Object.keys(inFile).join(", ") || "no values"}` : "not found"}`,
    );
    if (missing.length > 0)
      io.log(`Unless the Worker already has them: ${howToSetSecrets(missing, target)}`);
  } else if (missing.length > 0) {
    throw new Error(howToSetSecrets(missing, target));
  }

  await must(["pnpm", "run", "verify"], "shown", "Fix the checks first.");

  io.log(dryRun ? "would build the seed migrations" : "Building the seed migrations");
  if (!dryRun) io.writeSeeds();

  const ids = new Map<string, string>();
  for (const folder of DATABASES) {
    const name = `${worker}-${folder}`;
    let id = found.find((database) => database.name === name)?.uuid;
    if (!id) {
      if (dryRun) io.log(`(only if ${name} does not exist yet)`);
      const created = await must(["cf", "d1", "create", "--name", name], "captured", "");
      id = dryRun ? `<id of ${name}>` : (JSON.parse(created) as { uuid: string }).uuid;
    }
    ids.set(folder, id);
  }
  for (const [folder, id] of ids) {
    await must(
      ["cf", "d1", "migrations", "apply", id, "--dir", `migrations/${folder}`],
      "shown",
      "Nothing was deployed.",
    );
  }

  // cf connects each binding to the existing database of the same name.
  const secrets = inFile ? ["--secrets-file", secretsFile] : [];
  const deployed = await must(["cf", "deploy", ...flags, ...secrets], "both", "");

  if (dryRun) {
    io.log("would check: the page answers 200 and /api/session without a cookie answers 401");
    return;
  }
  const url = deployed.match(/https:\/\/[\w.-]+\.workers\.dev/)?.[0];
  if (!url) throw new Error("Deployed, but the output shows no workers.dev address to test.");
  for (const [path, expected] of [
    ["/", 200],
    ["/api/session", 401],
  ] as const) {
    let status = 0;
    // A new address can take a moment to answer.
    for (let attempt = 0; attempt < 6 && status !== expected; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 5000));
      status = await io.fetch(url + path).then(
        (response) => response.status,
        () => 0,
      );
    }
    if (status !== expected) {
      throw new Error(`Smoke test failed: ${url}${path} answered ${status}, not ${expected}.`);
    }
    io.log(`ok ${status} ${url}${path}`);
  }
}

const terminal: Io = {
  run(command, output) {
    const [program, ...args] = command;
    if (program !== "cf") {
      try {
        execSync(command.join(" "), { cwd: root, stdio: "inherit" });
        return Promise.resolve({ ok: true, output: "" });
      } catch {
        return Promise.resolve({ ok: false, output: "" });
      }
    }
    const child = spawn(process.execPath, [join(root, "node_modules/cf/bin/cf"), ...args], {
      cwd: root,
      stdio: output === "shown" ? "inherit" : ["inherit", "pipe", "pipe"],
    });
    let text = "";
    child.stdout?.on("data", (chunk) => {
      text += chunk;
      if (output === "both") process.stdout.write(chunk);
    });
    child.stderr?.on("data", (chunk) => {
      if (output === "both") text += chunk;
      process.stderr.write(chunk);
    });
    return new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", (code) => resolve({ ok: code === 0, output: text }));
    });
  },
  fetch: (url) => fetch(url),
  secretNames(name) {
    const file = join(root, name);
    return existsSync(file) ? namesIn(readFileSync(file, "utf8")) : null;
  },
  branch: () => execSync("git branch --show-current", { cwd: root, encoding: "utf8" }).trim(),
  writeSeeds: () => writeSeeds(root),
  log: (line) => console.log(line),
};

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    const unknown = args.filter((arg) => !["--dry-run", "--staging"].includes(arg));
    if (unknown.length > 0) throw new Error(`Unknown argument: ${unknown.join(" ")}`);
    await release(
      { dryRun: args.includes("--dry-run"), staging: args.includes("--staging") },
      terminal,
    );
  } catch (error) {
    console.error(`Release stopped: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
