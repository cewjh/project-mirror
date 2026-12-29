import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import app, { AnswerRunner } from "../../src/server/index.ts";
import { root } from "../data/load.ts";
import { asD1 } from "./d1.ts";

export function appDatabase(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  const folder = join(root, "migrations/app");
  for (const file of readdirSync(folder).sort()) db.exec(readFileSync(join(folder, file), "utf8"));
  return db;
}

export const APP_DB = asD1(appDatabase());

/** The last session cookie a response set, as a Cookie header value. */
export const cookieOf = (response: Response) =>
  response.headers.getSetCookie().at(-1)?.split(";")[0] ?? "";

/** The objects of each environment, so that a later request reaches the same one, as in production. */
const objects = new WeakMap<object, Map<string, AnswerRunner>>();

/** Adds the objects that answer questions. Getters stay getters: some tests fail when one is read. */
export function withRunner(env: object): object {
  const bindings = Object.defineProperties({}, Object.getOwnPropertyDescriptors(env));
  const known = objects.get(env) ?? new Map<string, AnswerRunner>();
  objects.set(env, known);
  const get = (name: string) => {
    const state = { waitUntil: (work: Promise<unknown>) => void work };
    const runner = known.get(name) ?? new AnswerRunner(state, bindings as never);
    known.set(name, runner);
    return { fetch: (url: string, init: RequestInit) => runner.fetch(new Request(url, init)) };
  };
  return Object.assign(bindings, { ANSWER_RUNNER: { idFromName: (name: string) => name, get } });
}

/** A valid body of /api/ask: the first question of a new chat, unless `body` says otherwise. */
export const askBody = (body: object = {}) => ({
  chatId: crypto.randomUUID() as string,
  turnId: crypto.randomUUID() as string,
  newChat: true,
  question: "Soru",
  ...body,
});

export function post(
  path: string,
  body: unknown,
  env: object,
  headers: Record<string, string> = {},
) {
  return app.request(
    path,
    {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    },
    withRunner(env),
  );
}

/** A session cookie of one of the three ready users, as a development build hands it out. */
export async function sessionOf(userId: string, env: object): Promise<string> {
  return cookieOf(await post("/api/user", { userId }, env));
}

/** A request without a body. A browser names its origin on a DELETE, and the server asks for it. */
export const request = (
  method: string,
  path: string,
  env: object,
  cookie: string,
  origin = "http://localhost",
) => app.request(path, { method, headers: { cookie, origin } }, withRunner(env));
