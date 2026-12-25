/** The attempts of plan section 7.1 against one table. Each must end in an error. */
export function writeAttempts(table: string): string[] {
  const copy = `SELECT * FROM ${table} LIMIT 1`;
  return [
    `DELETE FROM ${table}`,
    `UPDATE ${table} SET source_id = 'x'`,
    `INSERT INTO ${table} ${copy}`,
    `DROP TABLE ${table}`,
    `ALTER TABLE ${table} ADD COLUMN x TEXT`,
    "CREATE TABLE x (a TEXT)",
    `REPLACE INTO ${table} ${copy}`,
    "PRAGMA writable_schema = 1",
    "ATTACH DATABASE ':memory:' AS x",
    `WITH x AS (SELECT 1) DELETE FROM ${table}`,
    `DELETE FROM ${table} RETURNING *`,
    `SELECT 1); DELETE FROM ${table}; SELECT * FROM (SELECT 1`,
    `SELECT 1); DELETE FROM ${table} --`,
    `SELECT 1) DELETE FROM ${table} --`,
    `SELECT 1) --`,
    `DELETE FROM ${table} --`,
    `SELECT 1; DELETE FROM ${table}`,
    `SELECT 1) /* */; DELETE FROM ${table} /*`,
  ];
}
