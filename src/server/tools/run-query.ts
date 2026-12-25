import { tool } from "ai";
import { z } from "zod";
import { type DatabaseName, databasesFor, type Reader, type Role, tablesFor } from "../access.ts";
import { notesForSql } from "../data/freshness-notes.ts";
import { MAX_ROWS, queryDb } from "../data/query-db.ts";

export const purpose = z
  .string()
  .min(1)
  .describe(
    "Always Turkish, never English: a short phrase that tells the user what this step does, for example 'Kasım satışlarını kanallara göre topluyor'",
  );

/** Returns null when this role and reader may query nothing. */
export function createRunQueryTool(
  role: Role,
  reader: Reader,
  databases: Record<DatabaseName, D1Database>,
) {
  // Only the allowed bindings are kept, so no input can reach another database.
  const allowed = new Map(databasesFor(role, reader).map((name) => [name, databases[name]]));
  const [first] = allowed.keys();
  if (!first) return null;

  const sql = z.string().describe("One SQLite SELECT or WITH query, without semicolons");
  const shape = { sql, purpose };

  return tool({
    description: `Runs one read-only query and returns at most ${MAX_ROWS} rows. Aggregate in SQL.`,
    inputSchema: z.object(
      reader === "single_agent"
        ? { ...shape, database: z.enum([...allowed.keys()] as [DatabaseName, ...DatabaseName[]]) }
        : shape,
    ),
    execute: async (input: { sql: string; purpose: string; database?: DatabaseName }) => {
      const db = allowed.get(reader === "single_agent" ? (input.database ?? first) : first);
      if (!db) return { error: "This database is not available." };
      const result = await queryDb(db, input.sql);
      if ("error" in result) return result;
      return {
        ...result,
        notes: notesForSql(input.sql, tablesFor(role, reader), result.rows.flat()),
      };
    },
  });
}
