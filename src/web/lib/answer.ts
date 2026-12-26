// Pure helpers that turn the parts of one answer into what the screen shows.

import { MAX_ANSWER_LENGTH, MAX_HISTORY } from "../../server/config.ts";
import {
  type AskMessage,
  type Attempt,
  type Evidence,
  type HiddenData,
  type Step,
  visibleParts,
} from "../../shared/ask.ts";
import { type Chart, chartSchema } from "../../shared/chart.ts";

/** The server's parts, plus the two that the transport adds. */
export type ScreenPart =
  | AskMessage["parts"][number]
  | { type: "data-note"; id?: string; data: string }
  | { type: "data-finished"; id?: string; data: true };

export type AnswerView = {
  attempt?: Attempt;
  steps: Step[];
  evidence: Evidence[];
  charts: Chart[];
  hidden: HiddenData[];
  note: string;
  text: string;
  textDone: boolean;
  /** The server ended the answer itself; a stopped or dropped stream never sets it. */
  finished: boolean;
};

export function readAnswer(parts: readonly ScreenPart[]): AnswerView {
  const view: AnswerView = {
    steps: [],
    evidence: [],
    charts: [],
    hidden: [],
    note: "",
    text: "",
    textDone: false,
    finished: false,
  };
  for (const part of visibleParts(parts as AskMessage["parts"]) as ScreenPart[]) {
    if (part.type === "data-attempt") view.attempt = part.data;
    else if (part.type === "data-step") view.steps.push(part.data);
    else if (part.type === "data-evidence") view.evidence.push(part.data);
    else if (part.type === "data-hidden") view.hidden.push(part.data);
    else if (part.type === "data-note") view.note = part.data;
    else if (part.type === "data-finished") view.finished = true;
    else if (part.type === "data-chart") {
      // An invalid block is skipped.
      const chart = chartSchema.safeParse(part.data);
      if (chart.success) view.charts.push(chart.data);
    } else if (part.type === "text") {
      view.text = part.text;
      view.textDone = part.state !== "streaming";
    }
  }
  return view;
}

export const isComplete = (view: AnswerView) =>
  view.finished && view.textDone && view.text.trim() !== "";

export type Section = { heading: string; markdown: string };
export type Split = { lead: string; intro: string; sections: Section[]; leadReady: boolean };

// A line that starts a heading, table, list, quote, or code block ends the first paragraph.
const BLOCK_START = /^(#{1,6}(\s|$)|\||[-*+]\s|\d+[.)]\s|>|```)/;

/** First paragraph, what follows it up to the first `##`, and the `##` sections. */
export function splitAnswer(source: string, streaming: boolean): Split {
  let text = source.replace(/\r\n/g, "\n").trimStart();
  // A heading that is still being written would flash as an empty or half heading.
  if (streaming) text = text.replace(/(^|\n)#{1,6}[^\n]*$/, "$1");

  const [before = "", ...chunks] = text.split(/^(?=## )/m).reduce<string[]>(
    (all, chunk) => {
      if (chunk.startsWith("## ")) all.push(chunk);
      else all[0] += chunk;
      return all;
    },
    [""],
  );
  const sections = chunks.map((chunk) => ({
    heading: chunk.slice(3, chunk.indexOf("\n") === -1 ? undefined : chunk.indexOf("\n")).trim(),
    markdown: chunk.trim(),
  }));

  const lines = before.split("\n");
  let end = 0;
  while (end < lines.length && lines[end]?.trim() && !BLOCK_START.test(lines[end] ?? "")) end++;
  const lead = lines.slice(0, end).join("\n").trim();
  const intro = lines.slice(end).join("\n").trim();
  // The first paragraph is over once something follows it.
  const leadReady = !streaming || end < lines.length - 1 || sections.length > 0;
  return { lead, intro, sections, leadReady };
}

/** Over this length the first paragraph uses the smaller size. */
export const isLongLead = (lead: string) => lead.length > 220;

export type Pair = { question: string; answer: string };

/** The last finished pairs of the open chat, in the limits the server accepts. */
export const buildHistory = (pairs: readonly Pair[]): Pair[] =>
  pairs
    .slice(-MAX_HISTORY)
    .map(({ question, answer }) => ({ question, answer: answer.slice(0, MAX_ANSWER_LENGTH) }));

export const AGENTS: Record<string, string> = {
  orchestrator: "Koordinatör",
  marketing: "Pazarlama uzmanı",
  sales: "Satış uzmanı",
  operations: "Operasyon uzmanı",
  product: "Ürün uzmanı",
  technology: "Teknoloji uzmanı",
  finance: "Finans uzmanı",
};
export const agentName = (agent: string) => AGENTS[agent] ?? agent;

const HIDDEN_AREAS: Record<HiddenData["area"], string> = {
  finance: "Finans verileri",
  management_meetings: "Yönetim toplantı notları",
};
export const hiddenText = ({ area, unchecked }: HiddenData) =>
  `${HIDDEN_AREAS[area]} bu kullanıcıya kapalı. Kontrol edilemeyen: ${unchecked.replace(/[.\s]+$/, "")}.`;

export const DOCUMENTS: Record<string, string> = {
  strategy: "Strateji belgesi",
  meeting_notes: "Toplantı notları",
  operations_report: "Operasyon raporu",
  technology_report: "Teknoloji raporu",
  finance_assumptions: "Finans varsayımları",
};

/** Evidence by department, in order of appearance. A document that several agents read counts once. */
export function groupEvidence(evidence: readonly Evidence[]) {
  const documents = new Set<string>();
  const groups = new Map<string, Evidence[]>();
  for (const item of evidence) {
    if (item.document) {
      if (documents.has(item.document)) continue;
      documents.add(item.document);
    }
    groups.set(item.agent, [...(groups.get(item.agent) ?? []), item]);
  }
  const queries = evidence.filter((item) => item.kind === "query").length;
  const summary = [
    queries > 0 ? `${queries} sorgu` : "",
    documents.size > 0 ? `${documents.size} belge` : "",
  ]
    .filter(Boolean)
    .join(", ");
  return { groups: [...groups], summary };
}

/** Raw cell values. A year gets no thousands separator. */
export function formatCell(value: string | number | null, column = "") {
  if (value === null) return "–";
  if (typeof value === "string") return value;
  return value.toLocaleString("tr-TR", {
    maximumFractionDigits: 4,
    useGrouping: !/year|yıl|yil/i.test(column),
  });
}

/** A failed query after which the same expert got a result from a new one. */
export const isRecovered = (step: Step) =>
  step.status === "failed" && step.followUp?.status === "done";

/** What happened after a step failed. The new query is named, because it may do another job. */
export function failureText({ tool, followUp }: Step, running: boolean) {
  if (tool === "ask_expert") {
    // The coordinator may ask the same expert again, so this never says that the view is missing.
    return `Uzman bu soruyu cevaplayamadı, diğer bilgilerle devam ${running ? "ediliyor" : "edildi"}.`;
  }
  if (tool !== "run_query") return "Başarısız.";
  if (followUp?.status === "done") {
    return `Sorgu hata verdi. Uzman yeni sorguyla devam etti: ${followUp.purpose}`;
  }
  if (followUp?.status === "failed") return "Yeniden denendi, yine sonuç alınamadı.";
  if (!running) return "Sorgudan sonuç alınamadı, bu bilgi cevapta eksik olabilir.";
  return followUp ? "Sorgu hata verdi, uzman yeniden deniyor." : "Sorgu hata verdi.";
}

/** The one line the finished steps collapse to, e.g. "6 uzman, 14 adım". */
export function stepSummary(steps: readonly Step[]) {
  const experts = new Set(steps.map((s) => s.agent).filter((a) => a !== "orchestrator"));
  const recovered = steps.filter(isRecovered).length;
  const failed = steps.filter((s) => s.status === "failed").length - recovered;
  return [
    experts.size > 0 ? `${experts.size} uzman` : "",
    `${steps.length} adım`,
    recovered > 0 ? `${recovered} sorgu yeniden denendi` : "",
    failed > 0 ? `${failed} adım başarısız` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

export function sourceLabel({ mode, model, recordedAt }: Attempt) {
  if (mode === "rules") return "Kural tabanlı rapor";
  if (mode === "simulation") return "Kural tabanlı simülasyon";
  const date = mode === "recorded" && recordedAt ? new Date(recordedAt) : null;
  const day =
    date && !Number.isNaN(date.getTime())
      ? date.toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" })
      : "";
  return [mode === "live" ? "Canlı" : "Kayıtlı yanıt", model, day].filter(Boolean).join(" · ");
}
