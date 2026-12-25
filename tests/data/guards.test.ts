import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { buildSeeds, readSource } from "../../scripts/build-seed.ts";
import { loadDatabase, root } from "./load.ts";

const RESTRICTED = "payroll_detail";
const files = readSource(join(root, "data/source"));

function edit(file: string, from: string, to: string) {
  const content = files[file] ?? "";
  expect(content).toContain(from);
  return { ...files, [file]: content.replace(from, to) };
}

test("restricted payroll data is nowhere in data, migrations, or the databases", () => {
  for (const folder of ["data", "migrations"]) {
    for (const entry of readdirSync(join(root, folder), { recursive: true, withFileTypes: true })) {
      // The package README only names the key in its access table; it holds no payroll data.
      if (!entry.isFile() || entry.name === "README.md") continue;
      const content = readFileSync(join(entry.parentPath, entry.name), "utf8");
      expect(content.includes(RESTRICTED), entry.name).toBe(false);
    }
  }
  const seeds = buildSeeds(files);
  for (const name of ["company", "finance"] as const) {
    const db = loadDatabase(name, seeds[name]);
    const tables = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table'").all();
    const rows = tables.map((table) => db.prepare(`SELECT * FROM ${table.name}`).all());
    expect(JSON.stringify([tables, rows])).not.toContain(RESTRICTED);
  }
});

test("the build refuses input that holds restricted payroll data", () => {
  const input = edit("finans/finance.json", "{", `{ "${RESTRICTED}": {},`);
  expect(() => buildSeeds(input)).toThrow(/refusing/);
});

test("a broken row stops the build", () => {
  const input = edit("satis/sales_daily.csv", "2026-06-01,arama,122", "2026-06-01,arama,");
  expect(() => buildSeeds(input)).toThrow(/sales_daily\.csv line 2/);
});

test("a daily total that differs from the monthly total stops the build", () => {
  const input = edit("pazarlama/marketing.csv", "903412", "903413");
  expect(() => buildSeeds(input)).toThrow(/does not match monthly total/);
});

test("a difference between sales and pipeline stops the build", () => {
  const input = edit("satis/pipeline_monthly.csv", "3587,534", "3587,535");
  expect(() => buildSeeds(input)).toThrow(/sales differs/);
});
