import { expect, test } from "vitest";
import { queryDb } from "../../src/server/data/query-db.ts";
import { createRunQueryTool } from "../../src/server/tools/run-query.ts";
import { asD1 } from "../helpers/d1.ts";
import { loadDatabases } from "../helpers/databases.ts";
import { execute } from "../helpers/execute.ts";

const databases = loadDatabases();
const company = asD1(databases.company);

test.each([
  ["a sub-query", "SELECT (SELECT SUM(sales) FROM sales_monthly WHERE month = '2026-11') AS n"],
  [
    "a CTE",
    "WITH m AS (SELECT sales FROM sales_monthly WHERE month = '2026-11') SELECT SUM(sales) AS n FROM m",
  ],
  [
    "a trailing semicolon and comment",
    "SELECT SUM(sales) AS n FROM sales_monthly WHERE month = '2026-11' -- CRM;",
  ],
])("%s works", async (_, sql) => {
  expect(await queryDb(company, sql)).toEqual({
    columns: ["n"],
    rows: [[1198]],
    truncated: false,
  });
});

test("UNION, window functions, ORDER BY and LIMIT work", async () => {
  const union = await queryDb(company, "SELECT 1 AS n UNION SELECT 2 ORDER BY n DESC LIMIT 1;");
  expect(union).toMatchObject({ rows: [[2]] });
  const window = await queryDb(
    company,
    "SELECT month, SUM(sales) OVER (ORDER BY month) AS total FROM sales_monthly ORDER BY month",
  );
  expect(window).toMatchObject({ columns: ["month", "total"], truncated: false });
});

test("columns are known without rows", async () => {
  const result = await queryDb(company, "SELECT month, sales FROM sales_monthly WHERE 0");
  expect(result).toEqual({ columns: ["month", "sales"], rows: [], truncated: false });
});

// The second query's unterminated comment swallows the wrapper's LIMIT.
test.each(["SELECT * FROM ads_daily", "SELECT * FROM ads_daily) /*"])(
  "at most 200 rows come back: %s",
  async (sql) => {
    const result = await queryDb(company, sql);
    expect(result).toMatchObject({ truncated: true });
    expect("rows" in result && result.rows).toHaveLength(200);
  },
);

test("exactly 200 rows are not truncated", async () => {
  const result = await queryDb(company, "SELECT * FROM ads_daily LIMIT 200");
  expect(result).toMatchObject({ truncated: false });
});

test("an SQL error comes back as text", async () => {
  const result = await queryDb(company, "SELECT nope FROM sales_monthly");
  expect(result).toEqual({ error: expect.stringContaining("nope") });
});

test("the tool adds the notes of what the query used", async () => {
  const marketing = createRunQueryTool("department_employee", "marketing", {
    company,
    finance: asD1(databases.finance),
  });
  const result = await execute(marketing, {
    sql: "SELECT attributed_sales FROM marketing_monthly",
    purpose: "Atıflı satışları okuyor",
  });
  expect(result.notes).toEqual([expect.stringContaining("TEC-02")]);
});
