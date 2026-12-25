import { expect, test } from "vitest";
import { answerQuestion } from "../../src/server/answer/answer-question.ts";
import { findRecorded } from "../../src/server/answer/recorded.ts";
import { DATA_VERSION } from "../../src/server/config.ts";
import { askRequestSchema } from "../../src/shared/ask.ts";
import { APP_DB, post, sessionOf } from "../helpers/app.ts";
import { asD1 } from "../helpers/d1.ts";
import { loadDatabases } from "../helpers/databases.ts";
import { chunksOf, textOf } from "../helpers/stream.ts";

const loaded = loadDatabases();
const databases = { company: asD1(loaded.company), finance: asD1(loaded.finance) };
const env = { APP_DB, COMPANY_DB: databases.company, FINANCE_DB: databases.finance };

async function ask(userId: string, body: object) {
  const cookie = await sessionOf(userId, env);
  return post("/api/ask", { question: "Soru", ...body }, env, { cookie });
}

const report = async (userId: string, questionId: string) =>
  textOf(await chunksOf(await ask(userId, { questionId })));

test("the stream starts with the attempt and keeps steps, evidence, and text in order", async () => {
  const response = await ask("yonetim", { questionId: "november-sales" });
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  const chunks = await chunksOf(response);
  const query = ["data-step", "data-evidence", "data-step"];
  expect(chunks.map((chunk) => chunk.type)).toEqual([
    "start",
    "data-attempt",
    ...query,
    ...query,
    "text-start",
    "text-delta",
    "text-end",
    "finish",
  ]);
  expect(chunks[1].data).toEqual({ mode: "rules", model: null });
  expect(chunks[2].data.status).toBe("running");
  expect(chunks[4]).toMatchObject({ id: chunks[2].id, data: { status: "done" } });
  expect(chunks[3].data).toMatchObject({
    kind: "query",
    columns: ["month", "leads", "sales", "revenue", "open_leads"],
  });
  expect(chunks[3].data.rows).toHaveLength(6);
  expect(chunks[3].data.rows[5].slice(0, 3)).toEqual(["2026-11", 15031, 1198]);
  expect(chunks[3].data.sql).toContain("sales_monthly");
  expect(chunks[3].data.notes).toEqual([
    "PIP: 2.594 lead hâlâ açık, bu yüzden Kasım satışları değişebilir.",
  ]);
  expect(textOf(chunks)).toContain("| Kasım | 15.031 | 1.198 | 4.786.863 |");
});

test.each(["yonetim", "finans"])("%s sees the December figures of the plan", async (userId) => {
  const text = await report(userId, "budget-30");
  for (const figure of [
    "5.409.150 TL | en az 5.000.000 TL | Sağlanıyor",
    "4.689.150 TL | en az 5.000.000 TL | Sağlanmıyor",
    "yaklaşık 14.996 | en fazla 15.800 (OPS-01) | Sağlanıyor",
    "yaklaşık 19.495 | en fazla 15.800 (OPS-01) | Sağlanmıyor",
    "%9,86 | en az %10 | Sağlanmıyor",
    "-%5,18 | en az %10 | Sağlanmıyor",
    "%9,75 | en az %10 | Sağlanmıyor",
    "%70,6 | en az %90 | Sağlanmıyor",
    "%95,1",
  ]) {
    expect(text).toContain(figure);
  }
});

test("free text without a model is explained, not an error", async () => {
  const response = await ask("finans", { question: "Ekim nasıldı?" });
  expect(response.status).toBe(200);
  const chunks = await chunksOf(response);
  expect(chunks[1].type).toBe("data-attempt");
  expect(textOf(chunks)).toContain("hazır sorulardan");
});

test("the request limits are enforced", async () => {
  const history = Array.from({ length: 6 }, () => ({ question: "a", answer: "b" }));
  for (const body of [{ question: "a".repeat(501) }, { question: " " }, { history }]) {
    expect((await ask("yonetim", body)).status).toBe(400);
  }
  expect(askRequestSchema.parse({ question: "a" }).history).toEqual([]);
});

// An in-test fixture: recordings in data/recorded come only from real runs.
const recording = {
  questionId: "november-sales",
  role: "finance",
  model: "test-model",
  recordedAt: "2026-12-01T10:00:00Z",
  dataVersion: DATA_VERSION,
  steps: [{ id: "s1", agent: "sales", purpose: "Test", status: "done" }],
  evidence: [
    {
      id: "e1",
      agent: "sales",
      kind: "query",
      sql: "SELECT 1",
      columns: ["1"],
      rows: [[1]],
      notes: [],
    },
  ],
  text: "Test metni",
};
const files = { "data/recorded/november-sales.finance.json": recording };

test("a recording is served only to its role and data version", () => {
  expect(findRecorded("november-sales", "finance", files)).toEqual(recording);
  expect(findRecorded("november-sales", "top_management", files)).toBeUndefined();
  expect(findRecorded("budget-30", "finance", files)).toBeUndefined();
  const stale = { "x/november-sales.finance.json": { ...recording, dataVersion: "1.0" } };
  expect(findRecorded("november-sales", "finance", stale)).toBeUndefined();
  const misnamed = { "x/november-sales.department_employee.json": recording };
  expect(findRecorded("november-sales", "department_employee", misnamed)).toBeUndefined();
  expect(findRecorded("november-sales", "finance", {})).toBeUndefined();
});

test("a recording is replayed unless the user asks for a new run", async () => {
  const request = askRequestSchema.parse({ question: "x", questionId: "november-sales" });
  const replay = async (rerun: boolean) => {
    const stream = answerQuestion("finance", { ...request, rerun }, databases, {
      recordings: files,
    });
    const chunks = [];
    for await (const chunk of stream ?? []) chunks.push(chunk);
    return chunks;
  };
  const chunks = await replay(false);
  expect(chunks.map((chunk) => chunk.type)).toEqual([
    "start",
    "data-attempt",
    "data-step",
    "data-evidence",
    "text-start",
    "text-delta",
    "text-end",
    "finish",
  ]);
  expect(chunks[1]).toMatchObject({ data: { mode: "recorded", model: "test-model" } });
  // Without a model a new run falls back to the recording again.
  expect((await replay(true))[1]).toMatchObject({ data: { mode: "recorded" } });
});
