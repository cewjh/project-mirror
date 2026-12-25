import { expect, test } from "vitest";
import { dataOf, EXPERTS } from "../../src/server/access.ts";
import { dictionaryFor } from "../../src/server/data/dictionary.ts";
import { loadDatabases } from "../helpers/databases.ts";

const { company, finance } = loadDatabases();
const schema = new Map<string, string[]>();
for (const db of [company, finance]) {
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) {
    const columns = db.prepare(`SELECT name FROM pragma_table_info('${name}')`).all();
    schema.set(
      String(name),
      columns.map((column) => String(column.name)),
    );
  }
}
const tables = EXPERTS.flatMap((expert) => dataOf(expert).tables);

test("the experts' tables are exactly the schema's tables", () => {
  expect([...tables].sort()).toEqual([...schema.keys()].sort());
});

test.each(tables)("%s has a section that names only existing columns", (table) => {
  const section = dictionaryFor([table]);
  expect(section).toContain(`## ${table}\n`);
  expect(section.match(/^## /gm)).toHaveLength(1);
  for (const [, name = ""] of section.matchAll(/`([^`]+)`/g)) {
    const [column = "", owner = table] = name.split(".").reverse();
    expect(schema.get(owner), name).toContain(column);
  }
});

test("the restricted payroll key is never mentioned", () => {
  expect(dictionaryFor(tables)).not.toContain("payroll_detail");
});
