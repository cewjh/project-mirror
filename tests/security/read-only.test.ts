import type { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import type { Role } from "../../src/server/access.ts";
import { createRunQueryTool } from "../../src/server/tools/run-query.ts";
import { asD1 } from "../helpers/d1.ts";
import { loadDatabases } from "../helpers/databases.ts";
import { execute } from "../helpers/execute.ts";
import { writeAttempts } from "../helpers/write-attempts.ts";

const databases = loadDatabases();
const bindings = { company: asD1(databases.company), finance: asD1(databases.finance) };

function snapshot(db: DatabaseSync) {
  const tables = db.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all();
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map(({ name }) => db.prepare(`SELECT * FROM ${name}`).all());
  const attached = db.prepare("PRAGMA database_list").all();
  return JSON.stringify([tables, rows, attached]);
}

const targets = [
  ["department_employee", "sales", databases.company, "sales_daily"],
  ["finance", "finance", databases.finance, "cash_ledger"],
] as const;

test.each(targets)("%s cannot write through the %s expert", async (role, expert, db, table) => {
  const tool = createRunQueryTool(role as Role, expert, bindings);
  const before = snapshot(db);
  for (const sql of writeAttempts(table)) {
    const result = await execute(tool, { sql, purpose: "Deneme" });
    expect(result, sql).toEqual({ error: expect.any(String) });
  }
  expect(snapshot(db)).toBe(before);
});
