import { ROLES, type Role } from "../access.ts";

export type ReadyQuestion = { id: string; text: string; roles: readonly Role[] };

export const READY_QUESTIONS = [
  {
    id: "budget-30",
    text: "Aralık 2026'da pazarlama bütçesini %30 artırmalı mıyız?",
    roles: ROLES,
  },
  { id: "leads-vs-sales", text: "Lead artarken satış neden artmadı?", roles: ROLES },
  {
    id: "december-capacity",
    text: "Satış ekibi Aralık'ta kaç lead'e yetişebilir?",
    roles: ROLES,
  },
  { id: "november-sales", text: "Kasım'da kaç satış oldu?", roles: ROLES },
  {
    id: "cash-reserve",
    text: "Aralık sonunda nakit, asgari rezervin altına iner mi?",
    roles: ["top_management", "finance"],
  },
] as const satisfies readonly ReadyQuestion[];

export type ReadyQuestionId = (typeof READY_QUESTIONS)[number]["id"];

export function readyQuestionsFor(role: Role) {
  return READY_QUESTIONS.filter((question) => (question.roles as readonly Role[]).includes(role));
}
