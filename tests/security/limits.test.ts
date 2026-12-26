import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { root } from "../data/load.ts";
import { appDatabase, cookieOf, post } from "../helpers/app.ts";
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
  const ask = (init: { signal?: AbortSignal } = {}) =>
    post(url("/api/ask"), { question: "Kasım nasıl geçti?" }, env, { cookie }, init);
  return { db, env, ask };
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

test("a browser that disconnects ends the run", async () => {
  const browser = new AbortController();
  const { requests } = fakeGemini(() => {
    browser.abort();
    return { calls: [askExpert("sales")] };
  });
  const { db, ask } = await production("yonetim");
  await (await ask({ signal: browser.signal })).text();
  await vi.waitFor(() => expect(db.prepare("SELECT * FROM active_runs").all()).toEqual([]));
  expect(requests).toHaveLength(1);
});
