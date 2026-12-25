import type { Role } from "../../src/server/access.ts";
import { answerQuestion, type Options } from "../../src/server/answer/answer-question.ts";
import { askRequestSchema } from "../../src/shared/ask.ts";
import { asD1 } from "./d1.ts";
import { loadDatabases } from "./databases.ts";

export const loaded = loadDatabases();
export const databases = { company: asD1(loaded.company), finance: asD1(loaded.finance) };

/** Every chunk of one answer. */
export async function run(role: Role, request: object, options: Options, dbs = databases) {
  const parsed = askRequestSchema.parse({ question: "Kasım nasıl geçti?", ...request });
  const chunks = [];
  for await (const chunk of answerQuestion(role, parsed, dbs, options) ?? []) chunks.push(chunk);
  // biome-ignore lint/suspicious/noExplicitAny: the tests read the parts by their type field
  return chunks as any[];
}

type Chunk = {
  type: string;
  id?: string;
  delta?: string;
  data?: { mode?: string; status?: string };
};

export const ofType = (chunks: Chunk[], type: string) =>
  chunks.filter((chunk) => chunk.type === type);
export const attempts = (chunks: Chunk[]) =>
  ofType(chunks, "data-attempt").map((chunk) => chunk.data?.mode);
/** What the browser shows: only what follows the latest attempt. */
export const shown = (chunks: Chunk[]) =>
  chunks.slice(chunks.findLastIndex((chunk) => chunk.type === "data-attempt"));
