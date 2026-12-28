import { expect, test, vi } from "vitest";
import { type Io, namesIn, release } from "../../scripts/release.ts";

const names = ["project-mirror-company", "project-mirror-finance", "project-mirror-app"];
const urlLine = "  https://project-mirror.example.workers.dev";

function fake({
  secretNames = null as Record<string, boolean> | null,
  existing = names,
  status = 200,
  branch = "main",
} = {}) {
  const commands: string[] = [];
  const lines: string[] = [];
  let seeds = 0;
  const io: Io = {
    async run(command) {
      const line = command.join(" ");
      commands.push(line);
      if (line.startsWith("cf d1 list")) {
        const output = JSON.stringify(existing.map((name) => ({ name, uuid: `id-${name}` })));
        return { ok: true, output };
      }
      if (line.startsWith("cf d1 create")) {
        return { ok: true, output: JSON.stringify({ uuid: `new-${command.at(-1)}` }) };
      }
      // A Worker that was never deployed has no secrets to list.
      if (line.startsWith("cf workers secrets list")) return { ok: false, output: "" };
      return { ok: true, output: urlLine };
    },
    fetch: async (url) => ({ status: url.endsWith("/api/session") ? 401 : status }),
    secretNames: () => secretNames,
    branch: () => branch,
    writeSeeds: () => seeds++,
    log: (line) => lines.push(line),
  };
  return { io, commands, lines, seeds: () => seeds };
}

const secrets = { GEMINI_API_KEY: true, ACCESS_CODE: true, SESSION_SECRET: true };

test("a dry run runs no command and writes no file", async () => {
  const { io, commands, lines, seeds } = fake();
  await release({ dryRun: true }, io);
  expect(commands).toEqual([]);
  expect(seeds()).toBe(0);
  expect(lines).toContain("would run cf d1 create --name project-mirror-app");
  expect(lines).toContain(
    "would run cf d1 migrations apply <id of project-mirror-app> --dir migrations/app",
  );
  expect(lines.join("\n")).not.toContain("--local");
});

test("a first release creates what is missing and uploads the secrets file", async () => {
  const { io, commands } = fake({ secretNames: secrets, existing: names.slice(0, 1) });
  await release({ dryRun: false }, io);
  expect(commands).toEqual([
    "cf d1 list --name project-mirror",
    "pnpm run verify",
    "cf d1 create --name project-mirror-finance",
    "cf d1 create --name project-mirror-app",
    "cf d1 migrations apply id-project-mirror-company --dir migrations/company",
    "cf d1 migrations apply new-project-mirror-finance --dir migrations/finance",
    "cf d1 migrations apply new-project-mirror-app --dir migrations/app",
    "cf deploy --secrets-file .env.production",
  ]);
});

test("a staging release touches only the Worker and databases of the test site", async () => {
  const { io, commands } = fake({ secretNames: secrets, branch: "next" });
  await release({ dryRun: false, staging: true }, io);
  expect(commands).toEqual([
    "cf d1 list --name project-mirror-next",
    "pnpm run verify",
    "cf d1 create --name project-mirror-next-company",
    "cf d1 create --name project-mirror-next-finance",
    "cf d1 create --name project-mirror-next-app",
    "cf d1 migrations apply new-project-mirror-next-company --dir migrations/company",
    "cf d1 migrations apply new-project-mirror-next-finance --dir migrations/finance",
    "cf d1 migrations apply new-project-mirror-next-app --dir migrations/app",
    "cf deploy --mode staging --secrets-file .env.staging",
  ]);
});

test("a production release from another branch stops before any command", async () => {
  const { io, commands } = fake({ secretNames: secrets, branch: "next" });
  await expect(release({ dryRun: false }, io)).rejects.toThrow("from main only");
  expect(commands).toEqual([]);
});

test("missing secrets stop the release before anything changes", async () => {
  const { io, commands } = fake();
  await expect(release({ dryRun: false }, io)).rejects.toThrow("Missing secrets: GEMINI_API_KEY");
  expect(commands).toEqual([
    "cf d1 list --name project-mirror",
    "cf workers secrets list --worker project-mirror",
  ]);
});

test("a wrong answer of the released page fails the release", async () => {
  vi.useFakeTimers();
  const { io } = fake({ secretNames: secrets, status: 500 });
  const result = expect(release({ dryRun: false }, io)).rejects.toThrow("answered 500");
  await vi.runAllTimersAsync();
  await result;
  vi.useRealTimers();
});

test("an empty line in the secrets file stops the release before anything is uploaded", async () => {
  const { io, commands } = fake({ secretNames: { ...secrets, ACCESS_CODE: false } });
  await expect(release({ dryRun: false }, io)).rejects.toThrow("no value for ACCESS_CODE");
  expect(commands).toEqual(["cf d1 list --name project-mirror"]);
});

test("only the names of the secrets file are read, and whether they have a value", () => {
  const file =
    '# comment\nGEMINI_API_KEY=abc\nexport ACCESS_CODE="x y"\nSESSION_SECRET=\nOTHER=""\nNOTE= # fill in\n';
  expect(namesIn(file)).toEqual({
    GEMINI_API_KEY: true,
    ACCESS_CODE: true,
    SESSION_SECRET: false,
    OTHER: false,
    NOTE: false,
  });
});
