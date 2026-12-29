import { expect, test } from "vitest";
import type { SavedTurn } from "../../src/shared/ask.ts";
import { toMessages, withSaved, withStatus } from "../../src/web/chats.ts";

const turn = (id: string, more: Partial<SavedTurn> = {}): SavedTurn => ({
  id,
  question: `soru ${id}`,
  questionId: null,
  status: "done",
  parts: [{ type: "text", text: "cevap" }],
  ...more,
});

test("a saved question becomes a question and an answer, without an empty answer", () => {
  expect(toMessages(turn("a", { questionId: "budget-30" }))).toEqual([
    {
      id: "a",
      role: "user",
      parts: [{ type: "text", text: "soru a" }],
      metadata: { status: "done", questionId: "budget-30" },
    },
    { id: "a-answer", role: "assistant", parts: [{ type: "text", text: "cevap" }] },
  ]);
  expect(toMessages(turn("a", { status: "running", parts: [] }))).toHaveLength(1);
});

test("the saved answer replaces only the question it belongs to", () => {
  const before = [
    ...toMessages(turn("a")),
    ...toMessages(turn("b", { status: "running", parts: [] })),
  ];
  const after = withSaved(before, turn("b"));
  expect(after.map(({ id }) => id)).toEqual(["a", "a-answer", "b", "b-answer"]);
  expect(after[2]?.metadata?.status).toBe("done");
  expect(withSaved(before, turn("c"))).toBe(before);
  expect(withStatus(before, "b", "failed").map(({ metadata }) => metadata?.status)).toEqual([
    "done",
    undefined,
    "failed",
  ]);
});
