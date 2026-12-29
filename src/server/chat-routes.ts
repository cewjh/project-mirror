import { type Context, Hono } from "hono";
import { createChats } from "./chats.ts";
import type { AppEnv } from "./session.ts";

/** The object that answers this question. The name lets a later request reach the same one. */
export const runnerOf = (env: AppEnv["Bindings"], turnId: string) =>
  env.ANSWER_RUNNER.get(env.ANSWER_RUNNER.idFromName(turnId));

const stopRun = (c: Context<AppEnv>, turnId: string) =>
  runnerOf(c.env, turnId).fetch("https://runner/stop", { method: "POST" });

const chatsOf = (c: Context<AppEnv>) =>
  createChats(c.env.APP_DB, {
    sessionId: c.var.session.id,
    userId: c.var.user.id,
    role: c.var.user.role,
  });

/** The saved chats of the caller. A chat of someone else looks like one that does not exist. */
export const chatRoutes = new Hono<AppEnv>()
  .get("/chats", async (c) => c.json({ chats: await chatsOf(c).list() }))
  .get("/chats/:chat", async (c) => {
    const turns = await chatsOf(c).turns(c.req.param("chat"));
    if (turns.length === 0) return c.json({ error: "not_found" }, 404);
    return json(`{"turns":[${turns.join(",")}]}`);
  })
  .delete("/chats/:chat", async (c) => {
    const running = await chatsOf(c).remove(c.req.param("chat"));
    if (!running) return c.json({ error: "not_found" }, 404);
    await Promise.all(running.map((turnId) => stopRun(c, turnId)));
    return c.json({ ok: true });
  })
  .get("/chats/:chat/turns/:turn", async (c) => {
    const [turn] = await chatsOf(c).turns(c.req.param("chat"), c.req.param("turn"));
    if (!turn) return c.json({ error: "not_found" }, 404);
    return json(`{"turn":${turn}}`);
  })
  .post("/chats/:chat/turns/:turn/stop", async (c) => {
    const turnId = c.req.param("turn");
    const found = await chatsOf(c).stop(c.req.param("chat"), turnId);
    if (!found) return c.json({ error: "not_found" }, 404);
    await stopRun(c, turnId);
    return c.json({ ok: true });
  });

const json = (body: string) =>
  new Response(body, { headers: { "content-type": "application/json; charset=utf-8" } });
