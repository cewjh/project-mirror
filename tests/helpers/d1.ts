import type { DatabaseSync } from "node:sqlite";

/** The part of D1 that the application uses, on node:sqlite. */
export function asD1(db: DatabaseSync): D1Database {
  const prepare = (sql: string) => ({
    async raw() {
      // Like D1, and unlike node:sqlite's prepare, run every statement in the text.
      if (sql.includes(";")) db.exec(sql);
      const statement = db.prepare(sql);
      statement.setReturnArrays(true);
      return [statement.columns().map((column) => column.name), ...statement.all()];
    },
  });
  return { prepare } as unknown as D1Database;
}
