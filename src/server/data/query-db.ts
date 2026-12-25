export const MAX_ROWS = 200;

/** The source tables hold only text and numbers. */
type Cell = string | number | null;

export type QueryResult =
  { columns: string[]; rows: Cell[][]; truncated: boolean } | { error: string };

/**
 * Runs SQL written by an agent. Read-only because the text becomes a sub-query of one SELECT:
 * a write is then a syntax error. D1 would run further statements after a semicolon, so none
 * is allowed. The wrapper's limit can be commented out, so the rows are cut here as well.
 */
export async function queryDb(db: D1Database, sql: string): Promise<QueryResult> {
  const statement = sql.trim().replace(/;$/, "");
  if (statement.includes(";")) {
    return { error: "Only one statement is allowed. Remove semicolons, also inside text values." };
  }
  try {
    const [columns, ...rows] = await db
      .prepare(`SELECT * FROM (\n${statement}\n) LIMIT ${MAX_ROWS + 1}`)
      .raw<Cell[]>({ columnNames: true });
    return { columns, rows: rows.slice(0, MAX_ROWS), truncated: rows.length > MAX_ROWS };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
