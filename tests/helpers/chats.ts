import type { ChatSummary, SavedTurn } from "../../src/shared/ask.ts";
import { appDatabase, askBody, cookieOf, post, request, sessionOf } from "./app.ts";
import { asD1 } from "./d1.ts";
import { databases } from "./team.ts";

/** One app with its own chats, and what a browser of one session can do there. */
export function chatApp(more: object = {}) {
  const db = appDatabase();
  const env = {
    APP_DB: asD1(db),
    COMPANY_DB: databases.company,
    FINANCE_DB: databases.finance,
    ...more,
  };
  async function browser(userId = "yonetim", from?: string) {
    const cookie = from
      ? cookieOf(await post("/api/user", { userId }, env, { cookie: from }))
      : await sessionOf(userId, env);
    const get = async (path: string) => request("GET", path, env, cookie);
    return {
      cookie,
      get,
      ask: (body: object) => post("/api/ask", askBody(body), env, { cookie }),
      list: async () =>
        ((await (await get("/api/chats")).json()) as { chats: ChatSummary[] }).chats,
      open: async (chatId: string) => {
        const response = await get(`/api/chats/${chatId}`);
        return response.status === 200
          ? ((await response.json()) as { turns: SavedTurn[] }).turns
          : response.status;
      },
      turn: (chatId: string, turnId: string) => get(`/api/chats/${chatId}/turns/${turnId}`),
      stop: (chatId: string, turnId: string) =>
        post(`/api/chats/${chatId}/turns/${turnId}/stop`, {}, env, { cookie }),
      remove: (chatId: string) => request("DELETE", `/api/chats/${chatId}`, env, cookie),
    };
  }
  return { db, env, browser };
}

export const ids = () => ({ chatId: crypto.randomUUID(), turnId: crypto.randomUUID() });
