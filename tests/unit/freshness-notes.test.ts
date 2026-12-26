import { expect, test } from "vitest";
import { EXPERTS, tablesFor } from "../../src/server/access.ts";
import { notesForDocument, notesForSql } from "../../src/server/data/freshness-notes.ts";

const ALL = EXPERTS.flatMap((expert) => tablesFor("top_management", expert));
const sources = (notes: string[]) => notes.map((note) => note.split(":")[0]);

test.each([
  ["SELECT m.ATTRIBUTED_SALES AS claimed FROM MARKETING_MONTHLY m", ["TEC-02"]],
  ["SELECT attributed_sales, attributed_revenue_try FROM marketing_monthly", ["TEC-02"]],
  ["select * from marketing_monthly", ["TEC-02"]],
  ["SELECT p.* FROM product_daily AS p", ["README"]],
  ["SELECT SUM(activated_7d) FROM product_monthly", ["README"]],
  ["SELECT month, SUM(sales) FROM sales_monthly GROUP BY month", ["PIP"]],
  ["SELECT * FROM operations_daily", ["TEC-01"]],
  ["SELECT date FROM system_daily", ["TEC-01"]],
  ["SELECT note FROM call_notes", ["README"]],
  ["SELECT value FROM finance_facts WHERE metric = 'forecast_collections_try'", ["FIN-A2"]],
  ["SELECT * FROM finance_facts", ["FIN-A2"]],
])("%s", (sql, expected) => {
  expect(sources(notesForSql(sql, ALL))).toEqual(expected);
});

test("a metric that arrives as a result value also gets its note", () => {
  const notes = notesForSql("SELECT metric FROM finance_facts", ALL, ["forecast_collections_try"]);
  expect(sources(notes)).toEqual(["FIN-A2"]);
});

test.each([
  "SELECT spend_try FROM marketing_monthly",
  "SELECT COUNT(*), SUM(spend_try * 2) FROM marketing_monthly",
  "SELECT new_customers FROM product_monthly",
  "SELECT * FROM sales_daily",
  "SELECT value FROM finance_facts WHERE metric = 'available_cash_try'",
])("no note: %s", (sql) => {
  expect(notesForSql(sql, ALL)).toEqual([]);
});

test("documents have their notes", () => {
  expect(sources(notesForDocument("meeting_notes"))).toEqual(["OPS-01", "MTG-03"]);
  expect(sources(notesForDocument("technology_report"))).toEqual(["TEC-04"]);
  expect(notesForDocument("strategy")).toEqual([]);
});
