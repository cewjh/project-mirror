import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { root } from "../data/load.ts";
import { appDatabase, askBody, cookieOf, post } from "../helpers/app.ts";
import { asD1 } from "../helpers/d1.ts";
import { fakeGemini, GEMINI, resultsIn } from "../helpers/gemini.ts";
import { askExpert, query } from "../helpers/model.ts";
import { databases } from "../helpers/team.ts";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function production(userId: string) {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const db = appDatabase();
  const env = {
    ...GEMINI,
    APP_DB: asD1(db),
    COMPANY_DB: databases.company,
    ACCESS_CODE: "open-sesame",
    SESSION_SECRET: "test-secret",
  };
  vi.stubEnv("DEV", false);
  const url = (path: string) => `https://app.test${path}`;
  const login = cookieOf(await post(url("/api/login"), { accessCode: env.ACCESS_CODE }, env));
  const cookie = cookieOf(await post(url("/api/user"), { userId }, env, { cookie: login }));
  const ask = (body: object = {}) =>
    post(url("/api/ask"), askBody({ question: "Kasım nasıl geçti?", ...body }), env, { cookie });
  return { db, env, cookie, ask };
}

test("a department employee's question cannot reach finance data", async () => {
  const { requests } = fakeGemini((input, agent) => {
    if (resultsIn(input).length > 0) return { text: "Finans verisi görünmüyor." };
    return agent === "orchestrator"
      ? { calls: [askExpert("finance"), askExpert("sales")] }
      : { calls: [query("SELECT * FROM finance_facts")] };
  });
  const { env, ask } = await production("calisan");
  // Reading the finance binding at all would break the request.
  Object.defineProperty(env, "FINANCE_DB", {
    get: () => {
      throw new Error("finance was read");
    },
  });
  const body = await (await ask()).text();
  expect(body).toContain("Finans verisi");
  expect(body).not.toContain("finance was read");
  expect(new Set(requests.map((request) => request.agent))).toEqual(
    new Set(["orchestrator", "sales"]),
  );
  // The attempted query itself and its error name the table.
  const received = JSON.stringify(requests).replaceAll("SELECT * FROM finance_facts", "");
  expect(received).toContain("no such table: finance_facts");
  expect(received.replaceAll("no such table: finance_facts", "")).not.toMatch(
    /meeting_notes|MTG-\d|cash_ledger|finance_facts|finance_assumptions|available_cash/,
  );
  const notes = readFileSync(join(root, "data/source/yonetim/meeting_notes.md"), "utf8")
    .split("\n")
    .filter((line) => line.length > 30);
  expect(notes.length).toBeGreaterThan(5);
  for (const line of notes)
    expect(received).not.toContain(JSON.stringify(line.trim()).slice(1, -1));
});

test("the route counts a live question for the session and releases it", async () => {
  fakeGemini(() => ({ text: "Yanıt." }));
  const { db, ask } = await production("yonetim");
  expect(await (await ask()).text()).toContain("Yanıt.");
  expect(
    db.prepare("SELECT questions FROM usage_daily WHERE user_id NOT LIKE 'login:%'").all(),
  ).toEqual([{ questions: 1 }]);
  await vi.waitFor(() => expect(db.prepare("SELECT * FROM active_runs").all()).toEqual([]));
});

test("a browser that disconnects does not end the run, and a stop does", async () => {
  let release = () => {};
  let started = 0;
  const { requests } = fakeGemini((input) =>
    resultsIn(input).length > 0 ? { text: "Yanıt." } : { calls: [askExpert("sales")] },
  );
  const answered = globalThis.fetch;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
    started++;
    await held;
    return answered(...args);
  });
  const { db, env, cookie, ask } = await production("yonetim");
  const statuses = () => db.prepare("SELECT status FROM turns ORDER BY n").all();

  const left = await ask();
  await left.body?.cancel();
  const chatId = crypto.randomUUID();
  const turnId = crypto.randomUUID();
  await ask({ chatId, turnId });
  expect(statuses()).toEqual([{ status: "running" }, { status: "running" }]);
  await vi.waitFor(() => expect(started).toBe(2));
  const stop = `https://app.test/api/chats/${chatId}/turns/${turnId}/stop`;
  expect((await post(stop, {}, env, { cookie })).status).toBe(200);
  release();

  await vi.waitFor(() => expect(db.prepare("SELECT * FROM active_runs").all()).toEqual([]));
  await vi.waitFor(() => expect(statuses()).toEqual([{ status: "done" }, { status: "stopped" }]));
  // Coordinator, expert, expert, coordinator: all of the first question. The call of the stopped one
  // was cancelled, so the stop reached the object that runs it.
  expect(requests).toHaveLength(4);
  expect(db.prepare("SELECT answer FROM turns ORDER BY n").all()).toEqual([
    { answer: "Yanıt." },
    { answer: null },
  ]);
});
