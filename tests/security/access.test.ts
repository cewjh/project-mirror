import { expect, test } from "vitest";
import {
  databasesFor,
  dataOf,
  documentsFor,
  EXPERTS,
  expertsFor,
  type Reader,
  ROLES,
  type Role,
} from "../../src/server/access.ts";
import { createReadDocumentTool } from "../../src/server/tools/read-document.ts";
import { createRunQueryTool } from "../../src/server/tools/run-query.ts";
import { asD1 } from "../helpers/d1.ts";
import { loadDatabases } from "../helpers/databases.ts";
import { execute } from "../helpers/execute.ts";

const READERS: Reader[] = [...EXPERTS, "orchestrator", "single_agent"];
const open = ["marketing", "sales", "operations", "product", "technology"];
const reports = { operations: ["operations_report"], technology: ["technology_report"] };

const MATRIX = {
  top_management: {
    experts: [...open, "finance"],
    single: ["company", "finance"],
    documents: {
      ...reports,
      orchestrator: ["strategy", "meeting_notes"],
      finance: ["finance_assumptions"],
      single_agent: [
        "strategy",
        "meeting_notes",
        "operations_report",
        "technology_report",
        "finance_assumptions",
      ],
    },
  },
  finance: {
    experts: [...open, "finance"],
    single: ["company", "finance"],
    documents: {
      ...reports,
      orchestrator: ["strategy"],
      finance: ["finance_assumptions"],
      single_agent: ["strategy", "operations_report", "technology_report", "finance_assumptions"],
    },
  },
  department_employee: {
    experts: open,
    single: ["company"],
    documents: {
      ...reports,
      orchestrator: ["strategy"],
      single_agent: ["strategy", "operations_report", "technology_report"],
    },
  },
};

test.each(ROLES)("access matrix of %s", (role) => {
  const expected = MATRIX[role];
  expect(expertsFor(role)).toEqual(expected.experts);
  for (const reader of READERS) {
    const databases =
      reader === "single_agent"
        ? expected.single
        : expected.experts.includes(reader)
          ? [reader === "finance" ? "finance" : "company"]
          : [];
    expect(databasesFor(role, reader), reader).toEqual(databases);
    const documents: Partial<Record<Reader, string[]>> = expected.documents;
    expect(documentsFor(role, reader), reader).toEqual(documents[reader] ?? []);
  }
});

test.each(["admin", "", "toString", "__proto__"])("the unknown name %o gets nothing", (name) => {
  expect(expertsFor(name as Role)).toEqual([]);
  for (const reader of READERS) {
    expect(databasesFor(name as Role, reader)).toEqual([]);
    expect(documentsFor(name as Role, reader)).toEqual([]);
  }
  expect(databasesFor("top_management", name as Reader)).toEqual([]);
  expect(documentsFor("top_management", name as Reader)).toEqual([]);
  expect(() => dataOf(name as never)).toThrow();
});

const loaded = loadDatabases();
const company = asD1(loaded.company);
const financeTrap = {
  prepare() {
    throw new Error("the finance database was reached");
  },
} as unknown as D1Database;

test.each(READERS)("an employee reaches no finance data as %s", async (reader) => {
  const query = createRunQueryTool("department_employee", reader, {
    company,
    finance: financeTrap,
  });
  if (query) {
    for (const table of dataOf("finance").tables) {
      for (const database of ["company", "finance", "toString"]) {
        const sql = `SELECT * FROM ${table}`;
        const result = await execute(query, { sql, database, purpose: "Deneme" });
        expect(result.error).toMatch(/no such table|not available/);
        expect(result.rows).toBeUndefined();
      }
    }
  }
  const read = createReadDocumentTool("department_employee", reader);
  if (read) {
    for (const name of ["finance_assumptions", "meeting_notes"]) {
      const result = await execute(read, { name, purpose: "Deneme" });
      expect(result).toEqual({ error: expect.any(String) });
    }
  }
});

test.each(READERS)("an employee gets no finance note as %s", async (reader) => {
  const bindings = { company, finance: financeTrap };
  const query = createRunQueryTool("department_employee", reader, bindings);
  if (!query) return;
  for (const sql of [
    "SELECT 'forecast_collections_try' AS x",
    "SELECT 1 AS x -- forecast_collections_try",
    "SELECT 'forecast_collections_try' AS x, * FROM (SELECT 'finance_facts')",
  ]) {
    const result = await execute(query, { sql, database: "company", purpose: "Deneme" });
    expect(result.notes, sql).toEqual([]);
  }
});

test("readers without data or documents get no tool", () => {
  const bindings = { company, finance: financeTrap };
  expect(createRunQueryTool("top_management", "orchestrator", bindings)).toBeNull();
  expect(createRunQueryTool("department_employee", "finance", bindings)).toBeNull();
  expect(createReadDocumentTool("department_employee", "finance")).toBeNull();
  expect(createReadDocumentTool("top_management", "marketing")).toBeNull();
});

test("an allowed document is returned whole with its notes", async () => {
  const tool = createReadDocumentTool("top_management", "orchestrator");
  const result = await execute(tool, { name: "meeting_notes", purpose: "Notları okuyor" });
  expect(result.text).toContain("MTG-04");
  expect(result.notes).toHaveLength(2);
  const assumptions = createReadDocumentTool("finance", "finance");
  const finance = await execute(assumptions, { name: "finance_assumptions", purpose: "Okuyor" });
  expect(finance.text).toMatch(/^FIN-A1: /);
  expect(finance.text).not.toContain("available_cash_try");
});
