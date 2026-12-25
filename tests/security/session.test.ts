import { afterEach, expect, test, vi } from "vitest";
import { READY_QUESTIONS } from "../../src/server/answer/ready-questions.ts";
import app from "../../src/server/index.ts";
import { APP_DB, appDatabase, cookieOf, post, sessionOf } from "../helpers/app.ts";
import { asD1 } from "../helpers/d1.ts";

const env = { APP_DB };
const production = { APP_DB, ACCESS_CODE: "open-sesame", SESSION_SECRET: "test-secret" };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const session = (cookie: string, bindings: object = env, path = "/api/session") =>
  app.request(path, { headers: { cookie } }, bindings);

const login = (accessCode: string, bindings: object = production) =>
  post("https://app.test/api/login", { accessCode }, bindings);

test("development starts a session without a code, as management", async () => {
  const response = await app.request("/api/session", {}, env);
  expect(await response.json()).toMatchObject({
    user: { id: "yonetim", name: "Üst yönetim" },
    users: [{ id: "yonetim" }, { id: "finans" }, { id: "calisan" }],
    freeTextEnabled: false,
    mode: "local",
  });
  expect(response.headers.getSetCookie()).toHaveLength(1);
});

test("switching the user keeps the session id", async () => {
  const first = cookieOf(await app.request("/api/session", {}, env));
  const second = cookieOf(await post("/api/user", { userId: "calisan" }, env, { cookie: first }));
  const id = (cookie: string) => decodeURIComponent(cookie).split("|")[0];
  expect(id(second)).toBe(id(first));
  const body = await (await session(second)).json();
  expect(body).toMatchObject({ user: { id: "calisan" } });
  expect(JSON.stringify(body)).not.toContain("cash-reserve");
});

test.each([
  ["yonetim", [], []],
  ["finans", ["meeting_notes"], []],
  ["calisan", ["finance", "meeting_notes"], ["finance"]],
])("the session of %s names what the user may not see", async (userId, hidden, locked) => {
  const body = (await (await session(await sessionOf(userId, env))).json()) as {
    hidden: string[];
    readyQuestions: { text: string }[];
    lockedQuestions: { text: string; needs: string }[];
  };
  expect(body.hidden).toEqual(hidden);
  expect(body.lockedQuestions.map(({ needs }) => needs)).toEqual(locked);
  // Every question is either offered or shown as locked.
  expect(body.readyQuestions.length + body.lockedQuestions.length).toBe(READY_QUESTIONS.length);
});

test("only the three ready users can be chosen", async () => {
  for (const userId of ["admin", "", "yonetim' OR '1"]) {
    expect((await post("/api/user", { userId }, env)).status).toBe(400);
  }
});

test("forged and altered cookies are refused", async () => {
  const cookie = await sessionOf("calisan", env);
  const altered = cookie.replace("calisan", "yonetim");
  expect(altered).not.toBe(cookie);
  for (const bad of [
    altered,
    "session=abc",
    `session=a%7Cyonetim%7C9999999999.${"A".repeat(43)}=`,
  ]) {
    expect((await session(bad)).status).toBe(401);
  }
});

test("a cookie expires after 7 days", async () => {
  const cookie = await sessionOf("finans", env);
  vi.useFakeTimers({ now: Date.now() + 7 * 24 * 60 * 60 * 1000 - 60_000 });
  expect((await session(cookie)).status).toBe(200);
  vi.setSystemTime(Date.now() + 120_000);
  expect((await session(cookie)).status).toBe(401);
});

test("a signed cookie for a user that no longer exists is refused", async () => {
  const db = appDatabase();
  const bindings = { APP_DB: asD1(db) };
  const cookie = await sessionOf("finans", bindings);
  db.exec("DELETE FROM users WHERE id = 'finans'");
  expect((await session(cookie, bindings)).status).toBe(401);
});

test("a role sent by the client changes nothing", async () => {
  const cookie = await sessionOf("calisan", env);
  const response = await app.request(
    "/api/session?role=top_management",
    { headers: { cookie, "x-role": "top_management", "x-user-id": "yonetim" } },
    env,
  );
  expect(JSON.stringify(await response.json())).not.toContain("cash-reserve");
});

test("a cross-site form post is refused", async () => {
  const response = await app.request(
    "/api/user",
    {
      method: "POST",
      headers: { "content-type": "text/plain", origin: "https://evil.test" },
      body: '{"userId":"yonetim"}',
    },
    env,
  );
  expect(response.status).toBe(403);
});

test.each([{}, { ACCESS_CODE: "open-sesame" }, { SESSION_SECRET: "test-secret" }])(
  "production without both secrets answers 503: %o",
  async (secrets) => {
    vi.stubEnv("DEV", false);
    const bindings = { APP_DB, ...secrets };
    expect((await session("", bindings)).status).toBe(503);
    expect((await login("open-sesame", bindings)).status).toBe(503);
    expect((await session("", bindings, "/api/anything")).status).toBe(503);
  },
);

test("production needs the access code and sets a protected cookie", async () => {
  vi.stubEnv("DEV", false);
  expect((await session("", production)).status).toBe(401);
  expect((await login("wrong")).status).toBe(401);
  const response = await login("open-sesame");
  const header = response.headers.get("set-cookie");
  expect(header).toMatch(/HttpOnly/);
  expect(header).toMatch(/Secure/);
  expect(header).toMatch(/SameSite=Lax/);
  expect(header).toMatch(/Max-Age=604800/);
  const body = await (await session(cookieOf(response), production)).json();
  expect(body).toMatchObject({ mode: "production" });
  expect(JSON.stringify(body)).not.toMatch(/test-secret|open-sesame/);
});

test("production refuses a cookie signed by a development build", async () => {
  const cookie = await sessionOf("yonetim", env);
  vi.stubEnv("DEV", false);
  expect((await session(cookie, production)).status).toBe(401);
});

test("wrong access codes are limited per caller and stored only as a hash", async () => {
  vi.stubEnv("DEV", false);
  const db = appDatabase();
  const bindings = { ...production, APP_DB: asD1(db) };
  const from = (ip: string, accessCode: string) =>
    post("https://app.test/api/login", { accessCode }, bindings, { "cf-connecting-ip": ip });

  // Right codes do not use up the failures.
  for (let i = 0; i < 3; i++) expect((await from("203.0.113.1", "open-sesame")).status).toBe(200);
  const tries = await Promise.all(Array.from({ length: 12 }, () => from("203.0.113.1", "wrong")));
  expect(tries.filter((response) => response.status === 401)).toHaveLength(10);
  expect((await from("203.0.113.1", "open-sesame")).status).toBe(429);
  expect((await from("203.0.113.2", "open-sesame")).status).toBe(200);
  expect(JSON.stringify(db.prepare("SELECT * FROM usage_daily").all())).not.toContain("203.0");
});
