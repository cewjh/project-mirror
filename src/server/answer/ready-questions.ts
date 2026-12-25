import { hiddenFrom, type Restricted, ROLES, type Role } from "../access.ts";

/** `needs` names the restricted data without which the question has no answer. */
export type ReadyQuestion = { id: string; text: string; needs?: Restricted };

export const READY_QUESTIONS = [
  {
    id: "budget-30",
    text: "Aralık 2026'da pazarlama bütçesini %30 artırmalı mıyız?",
  },
  { id: "leads-vs-sales", text: "Lead artarken satış neden artmadı?" },
  {
    id: "december-capacity",
    text: "Satış ekibi Aralık'ta kaç lead'e yetişebilir?",
  },
  { id: "november-sales", text: "Kasım'da kaç satış oldu?" },
  {
    id: "cash-reserve",
    text: "Aralık sonunda nakit, asgari rezervin altına iner mi?",
    needs: "finance",
  },
] as const satisfies readonly ReadyQuestion[];

export type ReadyQuestionId = (typeof READY_QUESTIONS)[number]["id"];

const isLocked = (question: ReadyQuestion, role: Role) =>
  question.needs !== undefined && hiddenFrom(role).includes(question.needs);

export function readyQuestionsFor(role: Role) {
  if (!ROLES.includes(role)) return [];
  return READY_QUESTIONS.filter((question) => !isLocked(question, role));
}

/** Shown without an id: this role cannot ask them. */
export function lockedQuestionsFor(role: Role) {
  return READY_QUESTIONS.flatMap((question: ReadyQuestion) =>
    question.needs && isLocked(question, role)
      ? [{ text: question.text, needs: question.needs }]
      : [],
  );
}
