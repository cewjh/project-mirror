/// <reference types="vite/client" />
import type { OTLPSink } from "agents/observability";
import { type Context, Hono } from "hono";
import { getCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { createMiddleware } from "hono/factory";
import { timingSafeEqual } from "hono/utils/buffer";
import { z } from "zod";
import { hiddenFrom, type Role } from "./access.ts";
import { lockedQuestionsFor, readyQuestionsFor } from "./answer/ready-questions.ts";
import { countLogin } from "./limits.ts";

export type User = { id: string; name: string; role: Role };
type Session = { id: string; userId: string; expires: number };
export type AppEnv = {
  Bindings: Env & {
    ACCESS_CODE?: string;
    SESSION_SECRET?: string;
    GEMINI_API_KEY?: string;
    GEMINI_BASE_URL?: string;
    /** Workers AI, declared for production only. */
    AI?: Ai;
    /** Agent traces, declared for production only. */
    OTLP?: OTLPSink;
  };
  Variables: { user: User; session: Session };
};

const COOKIE = "session";
const LIFETIME_SECONDS = 7 * 24 * 60 * 60;
const DEFAULT_USER = "yonetim";

// The fixed key exists only in the development build; the production build drops it.
const signingKey = (c: Context<AppEnv>) =>
  import.meta.env.DEV ? "local-development-only-signing-key" : (c.env.SESSION_SECRET ?? "");

const now = () => Math.floor(Date.now() / 1000);
const newSession = (): Session => ({
  id: crypto.randomUUID(),
  userId: DEFAULT_USER,
  expires: now() + LIFETIME_SECONDS,
});

async function writeCookie(c: Context<AppEnv>, session: Session) {
  const value = `${session.id}|${session.userId}|${session.expires}`;
  await setSignedCookie(c, COOKIE, value, signingKey(c), {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    maxAge: session.expires - now(),
    secure: !(import.meta.env.DEV && new URL(c.req.url).protocol === "http:"),
  });
}

/** Undefined without a cookie, null for a forged, altered, or expired one. */
async function readCookie(c: Context<AppEnv>): Promise<Session | null | undefined> {
  const value = await getSignedCookie(c, signingKey(c), COOKIE);
  // A malformed signature reads as undefined too; only a cookie that was never sent is "missing".
  if (!value) return getCookie(c, COOKIE) === undefined ? undefined : null;
  const [id = "", userId = "", expires = ""] = value.split("|");
  return Number(expires) > now() ? { id, userId, expires: Number(expires) } : null;
}

const findUser = (c: Context<AppEnv>, id: string) =>
  c.env.APP_DB.prepare("SELECT id, name, role FROM users WHERE id = ?").bind(id).first<User>();

/** Puts the user on the context. The role comes from the database row only. */
const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  let session = await readCookie(c);
  if (session === undefined && import.meta.env.DEV) {
    session = newSession();
    await writeCookie(c, session);
  }
  const user = session && (await findUser(c, session.userId));
  if (!session || !user) return c.json({ error: "unauthorized" }, 401);
  c.set("session", session);
  c.set("user", user);
  await next();
});

const loginSchema = z.object({ accessCode: z.string().max(200) });
const userSchema = z.object({ userId: z.string().max(50) });
const readBody = async (c: Context<AppEnv>) => c.req.json().catch(() => null);

/** Mounted first under /api: every route registered after it needs a session. */
export const sessionRoutes = new Hono<AppEnv>()
  .use(async (c, next) => {
    const configured = c.env?.ACCESS_CODE && c.env.SESSION_SECRET;
    if (!import.meta.env.DEV && !configured) return c.json({ error: "not_configured" }, 503);
    await next();
  })
  .use(csrf())
  .post("/login", async (c) => {
    const body = loginSchema.safeParse(await readBody(c));
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    if (!import.meta.env.DEV) {
      // Counted before the check, so parallel guesses cannot pass the limit.
      const caller = c.req.header("cf-connecting-ip") ?? "unknown";
      const tried = await countLogin(c.env.APP_DB, `${c.env.SESSION_SECRET}|${caller}`);
      if (!tried) return c.json({ error: "too_many_attempts" }, 429);
      const allowed = await timingSafeEqual(body.data.accessCode, c.env.ACCESS_CODE ?? "");
      if (!allowed) return c.json({ error: "unauthorized" }, 401);
      await tried.forget();
    }
    await writeCookie(c, newSession());
    return c.json({ ok: true });
  })
  .use(requireUser)
  .post("/user", async (c) => {
    const body = userSchema.safeParse(await readBody(c));
    const user = body.success ? await findUser(c, body.data.userId) : null;
    if (!user) return c.json({ error: "invalid_request" }, 400);
    await writeCookie(c, { ...c.var.session, userId: user.id });
    return c.json({ user: { id: user.id, name: user.name } });
  })
  .get("/session", async (c) => {
    const { id, name, role } = c.var.user;
    const { results } = await c.env.APP_DB.prepare("SELECT id, name FROM users").all();
    return c.json({
      user: { id, name },
      users: results,
      readyQuestions: readyQuestionsFor(role).map(({ id, text }) => ({ id, text })),
      lockedQuestions: lockedQuestionsFor(role),
      hidden: hiddenFrom(role),
      freeTextEnabled: Boolean(c.env.GEMINI_API_KEY || c.env.AI),
      mode: import.meta.env.DEV ? "local" : "production",
    });
  });
