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
  const [name] = databasesFor(role, reader);
  if (!name) return null;
  // The only binding this tool ever touches, so no input can reach another database.
  const db = databases[name];

  return tool({
    description: `Runs one read-only query and returns at most ${MAX_ROWS} rows. Aggregate in SQL.`,
    inputSchema: z.object({
      sql: z.string().describe("One SQLite SELECT or WITH query, without semicolons"),
      purpose,
    }),
    execute: async (input) => {
      const result = await queryDb(db, input.sql);
      if ("error" in result) return result;
      return {
        ...result,
        notes: notesForSql(input.sql, tablesFor(role, reader), result.rows.flat()),
      };
    },
  });
}
