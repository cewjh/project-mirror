import { afterEach, expect, test, vi } from "vitest";
import { createChats, saveAnswer } from "../../src/server/chats.ts";
import {
  CHAT_LIFETIME_MS,
  MAX_ANSWER_LENGTH,
  MAX_CHATS,
  MAX_HISTORY,
  MAX_PARTS_BYTES,
  MAX_TURNS,
  STALE_RUN_MS,
} from "../../src/server/config.ts";
import { AnswerRunner } from "../../src/server/index.ts";
import { type AskMessage, visibleParts } from "../../src/shared/ask.ts";
import { appDatabase } from "../helpers/app.ts";
import { chatApp, ids } from "../helpers/chats.ts";
import { asD1 } from "../helpers/d1.ts";
import { fakeGemini, GEMINI } from "../helpers/gemini.ts";
import { chunksOf, messageParts, textOf } from "../helpers/stream.ts";

vi.spyOn(console, "log").mockImplementation(() => {});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const READY = { questionId: "november-sales" };

test("a question and its answer come back with exactly the parts the browser had", async () => {
  const { browser } = chatApp();
  const me = await browser();
  const { chatId, turnId } = ids();
  const chunks = await chunksOf(
    await me.ask({ chatId, turnId, ...READY, question: "başka metin" }),
  );
  const [turn, ...others] = (await me.open(chatId)) as { parts: unknown }[];
  expect(others).toEqual([]);
  expect(turn).toMatchObject({ id: turnId, questionId: "november-sales", status: "done" });
  // The text of the ready question, not what the browser sent beside its id.
  expect(turn).toMatchObject({ question: "Kasım'da kaç satış oldu?" });
  expect(turn?.parts).toEqual(JSON.parse(JSON.stringify(visibleParts(await messageParts(chunks)))));
  expect(await me.list()).toMatchObject([{ id: chatId, title: "Kasım'da kaç satış oldu?" }]);
});

test("the answer is saved before the stream ends, so a fast follow-up is allowed", async () => {
  const { browser } = chatApp();
  const me = await browser();
  const { chatId } = ids();
  for (const newChat of [true, false, false]) {
    const response = await me.ask({ chatId, newChat, ...READY });
    expect(response.status).toBe(200);
    await response.text();
  }
  expect(await me.open(chatId)).toHaveLength(3);
});

test("a browser that leaves still gets the answer later", async () => {
  const { browser } = chatApp();
  const me = await browser();
  const { chatId, turnId } = ids();
  await (await me.ask({ chatId, turnId, questionId: "budget-30" })).body?.cancel();
  await vi.waitFor(async () => {
    const { turn } = (await (await me.turn(chatId, turnId)).json()) as {
      turn: { status: string; parts: AskMessage["parts"] };
    };
    expect(turn.status).toBe("done");
    expect(JSON.stringify(turn.parts)).toContain("bütçeyi %30 artırmayın");
  });
});

test("only the last live answers of the same chat reach the model, never those of the browser", async () => {
  let count = 0;
  const { requests } = fakeGemini(() => ({ text: `yanıt-${++count}` }));
  const { env, browser } = chatApp(GEMINI);
  const me = await browser();
  const { chatId } = ids();
  const other = ids();
  await (await me.ask({ chatId: other.chatId, question: "yabancı" })).text();

  // A rule-based answer in the middle: saved and shown, but not for the model.
  const key = env as { GEMINI_API_KEY?: string };
  for (let i = 1; i <= MAX_HISTORY + 2; i++) {
    await (await me.ask({ chatId, newChat: i === 1, question: `soru-${i}` })).text();
    if (i === 3) {
      key.GEMINI_API_KEY = undefined;
      await (await me.ask({ chatId, newChat: false, questionId: "budget-30" })).text();
      await (await me.ask({ chatId, newChat: false, ...READY })).text();
      await (await me.ask({ chatId, newChat: false, question: "modelsiz" })).text();
      key.GEMINI_API_KEY = GEMINI.GEMINI_API_KEY;
    }
  }
  const forged = [{ question: "sahte", answer: "sahte" }];
  await (await me.ask({ chatId, newChat: false, question: "son", history: forged })).text();

  const seen = requests.at(-1)?.input.contents.map(({ role, parts }) => [role, parts[0]?.text]);
  const expected = [];
  // The first answer of all belongs to the other chat.
  for (let i = 3; i <= MAX_HISTORY + 2; i++) {
    expected.push(["user", `soru-${i}`], ["model", `yanıt-${i + 1}`]);
  }
  expect(seen).toEqual([...expected, ["user", "son"]]);
  expect(await me.open(chatId)).toHaveLength(MAX_HISTORY + 6);
});

/** The storage alone, for states that take many questions to reach. */
function storage() {
  const db = appDatabase();
  const APP_DB = asD1(db);
  const chats = createChats(APP_DB, { sessionId: "s", userId: "yonetim", role: "top_management" });
  const start = (turn: Partial<Parameters<typeof chats.start>[0]> = {}) =>
    chats.start({ ...ids(), newChat: true, question: "Soru", ...turn });
  const rows = () => db.prepare("SELECT id, status, answer, parts FROM turns ORDER BY n").all();
  return { db, APP_DB, chats, start, rows };
}
const live = (text: string, ...more: AskMessage["parts"]): AskMessage["parts"] => [
  { type: "data-attempt", data: { mode: "live", model: "m" } },
  ...more,
  { type: "text", text, state: "done" },
  { type: "data-finished", data: true },
];

test("one question runs per chat, and a run left by a crash reads as failed", async () => {
  vi.useFakeTimers({ now: new Date("2026-12-01T10:00:00Z") });
  const { chats, start } = storage();
  const { chatId, turnId } = ids();
  const next = { chatId, newChat: false };
  expect(await start({ chatId, turnId })).toBeNull();
  expect(await start(next)).toBe("running");
  expect(await start({ ...next, retryOf: turnId })).toBe("running");
  // Another chat is free.
  expect(await start()).toBeNull();

  vi.setSystemTime(Date.now() + STALE_RUN_MS + 1);
  expect(JSON.parse((await chats.turns(chatId))[0] ?? "")).toMatchObject({ status: "failed" });
  expect(await start({ ...next, retryOf: turnId })).toBeNull();
  expect(await chats.turns(chatId)).toHaveLength(1);
});

test("a retry replaces an unfinished question and never a finished one", async () => {
  const { APP_DB, chats, start } = storage();
  const { chatId, turnId } = ids();
  await start({ chatId, turnId });
  await chats.stop(chatId, turnId);
  const second = ids().turnId;
  // Also when the browser takes the chat for a new one.
  expect(await start({ chatId, turnId: second, retryOf: turnId })).toBeNull();
  expect(await chats.turns(chatId)).toHaveLength(1);
  await saveAnswer(APP_DB, second, live("Yanıt."), false);
  expect(await start({ chatId, newChat: false, retryOf: second })).toBe("running");
  expect(JSON.parse((await chats.turns(chatId))[0] ?? "")).toMatchObject({
    id: second,
    status: "done",
  });
  // A question that was sent twice is asked once.
  expect(await start({ chatId, turnId: second, newChat: false })).toBe("running");
});

test("a chat and the list of chats are bounded", async () => {
  const { APP_DB, db, chats, start } = storage();
  const { chatId } = ids();
  for (let i = 0; i < MAX_TURNS; i++) {
    const { turnId } = ids();
    expect(await start({ chatId, turnId, newChat: i === 0 })).toBeNull();
    await saveAnswer(APP_DB, turnId, live("Yanıt."), false);
  }
  expect(await start({ chatId, newChat: false })).toBe("full");
  for (let i = 0; i < MAX_CHATS; i++) await start({ question: `Sohbet ${i}` });
  const titles = (await chats.list()).map(({ title }) => title);
  expect(titles).toHaveLength(MAX_CHATS);
  expect(titles[0]).toBe(`Sohbet ${MAX_CHATS - 1}`);
  expect(titles).not.toContain("Soru");
  // The questions of a deleted chat go with it.
  expect(db.prepare("SELECT COUNT(*) AS n FROM turns").get()).toEqual({ n: MAX_CHATS });
});

test("a chat is gone 7 days after its last question and is deleted with the next chat", async () => {
  vi.useFakeTimers({ now: new Date("2026-12-01T10:00:00Z") });
  const { APP_DB, db, chats, start } = storage();
  const { chatId, turnId } = ids();
  await start({ chatId, turnId });
  await saveAnswer(APP_DB, turnId, live("Yanıt."), false);
  vi.setSystemTime(Date.now() + CHAT_LIFETIME_MS - 1000);
  const second = ids().turnId;
  expect(await start({ chatId, turnId: second, newChat: false })).toBeNull();
  await saveAnswer(APP_DB, second, live("Yanıt."), false);
  vi.setSystemTime(Date.now() + CHAT_LIFETIME_MS + 1000);
  expect(await chats.list()).toEqual([]);
  expect(await chats.turns(chatId)).toEqual([]);
  expect(await start({ chatId, newChat: false })).toBe("not_found");
  expect(await chats.remove(chatId)).toBeNull();
  await start();
  expect(db.prepare("SELECT COUNT(*) AS n FROM chats").get()).toEqual({ n: 1 });
  expect(db.prepare("SELECT COUNT(*) AS n FROM turns").get()).toEqual({ n: 1 });
});

test.each<[string, AskMessage["parts"], boolean, string, string | null]>([
  ["a finished live answer", live("Yanıt."), false, "done", "Yanıt."],
  ["a stopped answer", live("Yanıt."), true, "stopped", null],
  ["an answer that broke off", live("Yanıt.").slice(0, -1), false, "failed", null],
  ["an empty answer", live(" "), false, "failed", null],
  ["nothing at all", [], false, "failed", null],
  ["a long answer", live("a".repeat(MAX_ANSWER_LENGTH + 5)), false, "done", "a".repeat(10_000)],
])("%s is saved with its status", async (_, parts, stopped, status, answer) => {
  const { APP_DB, start, rows } = storage();
  const { turnId } = ids();
  await start({ turnId });
  await saveAnswer(APP_DB, turnId, parts, stopped);
  expect(rows()).toMatchObject([{ status, answer }]);
});

test("a stop that came first wins over the end of the answer", async () => {
  const { APP_DB, chats, start, rows } = storage();
  const { chatId, turnId } = ids();
  await start({ chatId, turnId });
  expect(await chats.stop(chatId, turnId)).toBe(true);
  await saveAnswer(APP_DB, turnId, live("Yanıt."), false);
  expect(rows()).toMatchObject([{ status: "stopped", answer: null }]);
});

test("an answer over the row limit is saved without its evidence", async () => {
  const { APP_DB, start, rows } = storage();
  const { turnId } = ids();
  await start({ turnId });
  // Turkish letters take two bytes, so characters alone would stay under the limit.
  const text = "ş".repeat(MAX_PARTS_BYTES / 2);
  const evidence = {
    type: "data-evidence" as const,
    data: { id: "1", agent: "sales", kind: "document" as const, text, notes: [] },
  };
  await saveAnswer(APP_DB, turnId, live("Yanıt.", evidence), false);
  const [row] = rows() as { status: string; parts: string }[];
  expect(row?.status).toBe("done");
  expect(JSON.parse(row?.parts ?? "")).toEqual(live("Yanıt."));
});

test("a failed save frees the chat and logs no content", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const { APP_DB, start, rows } = storage();
  const { turnId } = ids();
  await start({ turnId });
  const broken = {
    prepare: (sql: string) => {
      if (sql.includes("parts =")) throw new Error("GIZLI");
      return APP_DB.prepare(sql);
    },
  } as D1Database;
  await saveAnswer(broken, turnId, live("GIZLI"), false);
  expect(rows()).toMatchObject([{ status: "failed", parts: null }]);
  expect(error.mock.calls).toEqual([["saving the answer failed:", "Error"]]);
  error.mockRestore();
});

test("a question whose object cannot be reached does not block its chat", async () => {
  const { db, browser } = chatApp();
  const me = await browser();
  vi.spyOn(console, "error").mockImplementationOnce(() => {});
  const fetching = vi
    .spyOn(AnswerRunner.prototype, "fetch")
    .mockRejectedValueOnce(new Error("overloaded"));
  expect((await me.ask(READY)).status).toBe(500);
  fetching.mockRestore();
  expect(db.prepare("SELECT status FROM turns").all()).toEqual([{ status: "failed" }]);
});

test("deleting a chat removes it and stops its question", async () => {
  let asked = 0;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  fakeGemini(() => ({ text: "Yanıt." }));
  const answered = globalThis.fetch;
  vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
    asked++;
    await held;
    return answered(...args);
  });
  const { db, browser } = chatApp(GEMINI);
  const me = await browser();
  const { chatId } = ids();
  const response = await me.ask({ chatId });
  await vi.waitFor(() => expect(asked).toBe(1));
  expect((await me.remove(chatId)).status).toBe(200);
  release();
  expect(textOf(await chunksOf(response))).toBe("");
  expect(await me.list()).toEqual([]);
  expect(db.prepare("SELECT * FROM turns").all()).toEqual([]);
  expect((await me.remove(chatId)).status).toBe(404);
  // A page that still shows the chat cannot bring it back.
  expect((await me.ask({ chatId, newChat: false })).status).toBe(404);
});
