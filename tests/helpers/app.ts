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

/** Adds the object that answers questions. Getters stay getters: some tests fail when one is read. */
export function withRunner(env: object): object {
  const bindings = Object.defineProperties({}, Object.getOwnPropertyDescriptors(env));
  const get = () => ({
    fetch: (url: string, init: RequestInit) =>
      new AnswerRunner(null, bindings as never).fetch(new Request(url, init)),
  });
  return Object.assign(bindings, { ANSWER_RUNNER: { newUniqueId: () => "id", get } });
}

export function post(
  path: string,
  body: unknown,
  env: object,
  headers: Record<string, string> = {},
  init: { signal?: AbortSignal } = {},
) {
  return app.request(
    path,
    {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      ...init,
    },
    withRunner(env),
  );
}

/** A session cookie of one of the three ready users, as a development build hands it out. */
export async function sessionOf(userId: string, env: object): Promise<string> {
  return cookieOf(await post("/api/user", { userId }, env));
}
