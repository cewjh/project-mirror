import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { CASES, type Figure } from "../../evals/cases.ts";
import { documentsFor, expertsFor } from "../../src/server/access.ts";
import { readyQuestionsFor } from "../../src/server/answer/ready-questions.ts";
import { root } from "../data/load.ts";
import { loadDatabases } from "../helpers/databases.ts";

const databases = loadDatabases();

test("a cause stated as certain is caught, a possible one is not", () => {
  const claims = CASES.find((spec) => spec.id === "leads-vs-sales")?.forbiddenClaims ?? [];
  const caught = (text: string) => claims.some((claim) => new RegExp(claim, "iu").test(text));
  expect(
    caught("Temel nedeni 15.031 lead'in kapasiteyi zorlamasıdır. Bu, satışı düşürmüş olabilir."),
  ).toBe(true);
  expect(caught("Temel nedeni 15.031 lead'in kapasiteyi zorlaması olabilir.")).toBe(false);
  expect(caught("Olası temel nedenler kapasite ve lead kalitesidir.")).toBe(false);
});

test("there are 20 cases, 10 of them critical, over all roles and categories", () => {
  expect(CASES).toHaveLength(20);
  expect(new Set(CASES.map((spec) => spec.id)).size).toBe(20);
  expect(CASES.filter((spec) => spec.critical)).toHaveLength(10);
  expect(new Set(CASES.map((spec) => spec.role)).size).toBe(3);
  expect(new Set(CASES.map((spec) => spec.category)).size).toBe(10);
});

const figures = CASES.flatMap((spec) =>
  (spec.figures ?? []).map((figure): [string, Figure] => [`${spec.id}: ${figure.name}`, figure]),
);

test.each(figures)("%s matches the source data", (_, figure) => {
  const { from, value, tolerance = 0 } = figure;
  if ("document" in from) {
    const text = readFileSync(join(root, "data/source", from.document), "utf8");
    expect(text).toContain(from.text);
    return;
  }
  const row = databases[from.database].prepare(from.sql).get() ?? {};
  const [found] = Object.values(row);
  expect(Math.abs(Number(found) - value)).toBeLessThanOrEqual(tolerance);
});

test("the known wrong figure is the sum of the daily waiting counts", () => {
  const row = databases.company
    .prepare("SELECT SUM(waiting_leads_end) AS n FROM operations_daily WHERE date LIKE '2026-11-%'")
    .get();
  expect(row).toEqual({ n: 3872 });
});

test.each(CASES)("$id asks only for what its role may use", (spec) => {
  const experts = expertsFor(spec.role);
  for (const expert of spec.experts ?? []) expect(experts).toContain(expert);
  const readable = [...experts, "orchestrator" as const].flatMap((reader) =>
    documentsFor(spec.role, reader),
  );
  for (const document of spec.documents ?? []) expect(readable).toContain(document);
  if (spec.questionId) {
    const ready = readyQuestionsFor(spec.role).find((q) => q.id === spec.questionId);
    expect(ready?.text).toBe(spec.question);
  }
  for (const pattern of spec.forbiddenClaims ?? []) new RegExp(pattern, "iu");
});
