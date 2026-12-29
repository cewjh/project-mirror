import { expect, test, vi } from "vitest";
import { post, request } from "../helpers/app.ts";
import { chatApp, ids } from "../helpers/chats.ts";

vi.spyOn(console, "log").mockImplementation(() => {});
const READY = { questionId: "november-sales" };

test("a chat is closed to other visitors, other users, and forged cookies", async () => {
  const { db, browser } = chatApp();
  const owner = await browser("finans");
  const { chatId, turnId } = ids();
  await (await owner.ask({ chatId, turnId, questionId: "cash-reserve" })).text();
  expect(await owner.open(chatId)).toHaveLength(1);
  const before = db.prepare("SELECT * FROM turns").all();

  // Every visitor can choose "finans", so the same user in another browser is someone else.
  for (const other of [
    await browser("finans"),
    await browser("yonetim", owner.cookie),
    await browser("calisan", owner.cookie),
  ]) {
    expect(await other.list()).toEqual([]);
    expect(await other.open(chatId)).toBe(404);
    expect((await other.turn(chatId, turnId)).status).toBe(404);
    expect((await other.stop(chatId, turnId)).status).toBe(404);
    expect((await other.remove(chatId)).status).toBe(404);
    // Neither continued nor taken over, with or without its ids.
    for (const newChat of [true, false]) {
      expect((await other.ask({ chatId, newChat, ...READY })).status).toBe(404);
      expect((await other.ask({ chatId, newChat, retryOf: turnId, ...READY })).status).toBe(404);
    }
    expect((await other.ask({ turnId, ...READY })).status).toBe(409);
  }
  expect(db.prepare("SELECT * FROM turns").all()).toEqual(before);
  // Back as the first user, the chat is there again.
  const again = await browser("finans", owner.cookie);
  expect(await again.open(chatId)).toHaveLength(1);
});

test("without a valid session there is no chat", async () => {
  const { env } = chatApp();
  const forged = "session=a%7Cyonetim%7C9999999999.AAAA";
  const chat = "/api/chats/a";
  for (const [method, path] of [
    ["GET", "/api/chats"],
    ["GET", chat],
    ["GET", `${chat}/turns/b`],
    ["DELETE", chat],
  ] as const) {
    expect((await request(method, path, env, forged)).status).toBe(401);
  }
  expect((await post(`${chat}/turns/b/stop`, {}, env, { cookie: forged })).status).toBe(401);
});

test("a user whose role changed cannot read the answers of the old role", async () => {
  const { db, browser } = chatApp();
  const me = await browser("finans");
  const { chatId } = ids();
  await (await me.ask({ chatId, questionId: "cash-reserve" })).text();
  db.exec("UPDATE users SET role = 'department_employee' WHERE id = 'finans'");
  expect(await me.list()).toEqual([]);
  expect(await me.open(chatId)).toBe(404);
  expect((await me.ask({ chatId, newChat: false, ...READY })).status).toBe(404);
});

test("another site cannot delete a chat with the cookie of the visitor", async () => {
  const { env, browser } = chatApp();
  const me = await browser();
  const { chatId } = ids();
  await (await me.ask({ chatId, ...READY })).text();
  const path = `/api/chats/${chatId}`;
  expect((await request("DELETE", path, env, me.cookie, "https://evil.test")).status).toBe(403);
  expect(await me.open(chatId)).toHaveLength(1);
});

test("a turn is found only under its own chat", async () => {
  const { browser } = chatApp();
  const me = await browser();
  const [first, second] = [ids(), ids()];
  for (const chat of [first, second]) await (await me.ask({ ...chat, ...READY })).text();
  expect((await me.turn(first.chatId, second.turnId)).status).toBe(404);
  expect((await me.stop(first.chatId, second.turnId)).status).toBe(404);
});

test("an unknown ready question saves nothing", async () => {
  const { db, browser } = chatApp();
  const me = await browser("calisan");
  expect((await me.ask({ questionId: "cash-reserve" })).status).toBe(404);
  expect(db.prepare("SELECT * FROM chats").all()).toEqual([]);
});
