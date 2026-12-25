import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const root = join(import.meta.dirname, "../..");

export function loadDatabase(name: "company" | "finance", seed: string): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(join(root, "migrations", name, "0001_schema.sql"), "utf8"));
  db.exec(seed);
  return db;
}
