import type { DatabaseSync } from "node:sqlite";

/** The part of D1 that the application uses, on node:sqlite. */
export function asD1(db: DatabaseSync): D1Database {
  const prepare = (sql: string, params: string[] = []) => ({
    bind: (...values: string[]) => prepare(sql, values),
    async first() {
      return db.prepare(sql).get(...params) ?? null;
    },
    async all() {
      return { results: db.prepare(sql).all(...params) };
    },
    async run() {
      return this.runNow();
    },
    runNow() {
      const statement = db.prepare(sql);
      if (statement.columns().length > 0) {
        return { results: statement.all(...params), meta: { changes: 0 } };
      }
      return { results: [], meta: { changes: Number(statement.run(...params).changes) } };
    },
    async raw() {
      // Like D1, and unlike node:sqlite's prepare, run every statement in the text.
      if (sql.includes(";")) db.exec(sql);
      const statement = db.prepare(sql);
      statement.setReturnArrays(true);
      return [statement.columns().map((column) => column.name), ...statement.all(...params)];
    },
  });
  // Like D1, a batch is one transaction that no other statement can slip into.
  const batch = async (statements: ReturnType<typeof prepare>[]) => {
    db.exec("BEGIN");
    try {
      const results = statements.map((statement) => statement.runNow());
      db.exec("COMMIT");
      return results;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };
  return { prepare: (sql: string) => prepare(sql), batch } as unknown as D1Database;
}
