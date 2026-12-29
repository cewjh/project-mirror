// Scripted server answers for the states a local server without a model key cannot produce.
import type { Page } from "@playwright/test";

export const session = {
  user: { id: "yonetim", name: "Üst yönetim" },
  users: [
    { id: "yonetim", name: "Üst yönetim" },
    { id: "finans", name: "Finans" },
    { id: "calisan", name: "Departman çalışanı" },
  ],
  readyQuestions: [
    { id: "budget-30", text: "Aralık 2026'da pazarlama bütçesini %30 artırmalı mıyız?" },
  ],
  lockedQuestions: [],
  hidden: [],
  freeTextEnabled: true,
  mode: "local",
};

export const mockSession = (page: Page) =>
  page.route("**/api/session", (route) => route.fulfill({ json: session }));

type Chunk = Record<string, unknown>;

export const sse = (chunks: Chunk[]) => ({
  status: 200,
  headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
  body: `${[{ type: "start" }, ...chunks].map((c) => `data: ${JSON.stringify(c)}\n\n`).join("")}data: [DONE]\n\n`,
});

export const text = (id: string, delta: string): Chunk[] => [
  { type: "text-start", id },
  { type: "text-delta", id, delta },
  { type: "text-end", id },
];

/** A complete answer ends like this. */
export const END: Chunk[] = [{ type: "data-finished", data: true }, { type: "finish" }];

export const attempt = (mode: string, model: string): Chunk => ({
  type: "data-attempt",
  data: { mode, model },
});

export const step = (
  id: string,
  agent: string,
  purpose: string,
  status = "done",
  more: Chunk = {},
): Chunk => ({
  type: "data-step",
  id,
  data: { id, agent, purpose, status, ...more },
});

const chart = (id: string, data: Chunk): Chunk => ({ type: "data-chart", id, data });

export const charts: Chunk[] = [
  chart("chart-1", {
    type: "line",
    title: "Lead arttı, satış değişmedi",
    x: ["Eylül", "Ekim", "Kasım"],
    series: [
      { name: "Lead", values: [10003, 12006, 15031] },
      { name: "Satış", values: [1202, 1197, 1198] },
    ],
  }),
  chart("chart-2", {
    type: "bar",
    title: "Kanallara göre katkı",
    unit: "TL",
    bars: [
      { label: "Arama", value: 1250000 },
      { label: "Sosyal medyada hızlı form ile gelen uzun adlı kanal", value: -420000 },
      { label: "İş ortaklığı", value: 0 },
    ],
  }),
  chart("chart-3", {
    type: "table",
    title: "Aylık görünüm",
    columns: ["Ay", "Lead", "Harcama (TL)", "Satış"],
    rows: [
      ["Eylül", "10.003", "2.000.926", "1.202"],
      ["Kasım", "15.031", "2.405.625", "1.198"],
    ],
  }),
  chart("chart-4", {
    type: "threshold",
    title: "%30 artışta ay sonu nakit",
    unit: "TL",
    label: "Ay sonu nakit",
    value: 4690000,
    limit: 5000000,
    met: false,
  }),
  chart("chart-5", {
    type: "conflict",
    title: "Kasım satışı için iki rakam var",
    figures: [
      { source: "CRM", value: "1.198", counts: true },
      { source: "Reklam platformları", value: "1.707", counts: false },
    ],
    reason: "Satış yalnızca CRM kaydıyla kesinleşir.",
  }),
  chart("chart-6", {
    type: "chain",
    title: "Satış neden artmadı",
    steps: [
      { text: "Lead sayısı hızlı formla arttı.", status: "known" },
      { text: "Hızlı form lead'leri daha az satışa dönüyor.", status: "suspected" },
    ],
  }),
];

const ANSWER = `Hayır. Bütçeyi artırmayın, önce gelen lead'leri satışa çevirin.

Eylül'den Kasım'a lead yarı yarıya arttı, satış yerinde saydı. Ayrıntı için [bağlantı](https://example.com) ![resim](https://example.com/x.png)

## Gerekçe
%30 artış, Aralık sonunda nakdi asgari rezervin altına indirir.

## Karşı görüş
Lead maliyeti iki ayda 200 TL'den 160 TL'ye düştü.

## Bilinmeyenler
Kasım sonunda 2.594 lead hâlâ açıktı.`;

export const liveAnswer = () =>
  sse([
    attempt("live", "ilk-model"),
    step("step-1", "marketing", "Harcamayı okuyor"),
    ...text("a", "BU METİN GÖRÜNMEMELİ"),
    attempt("live", "ikinci-model"),
    step("second-step-1", "marketing", "Harcama ve lead sayısını aylara göre topluyor"),
    step("second-step-2", "finance", "Aralık sonu nakdini iki bütçe için hesaplıyor"),
    {
      type: "data-evidence",
      id: "second-step-1",
      data: {
        id: "second-step-1",
        agent: "marketing",
        kind: "query",
        sql: "SELECT month, SUM(spend_try) AS spend_try\nFROM marketing_monthly\nGROUP BY month",
        columns: ["month", "spend_try"],
        rows: [
          ["2026-09", 2000926],
          ["2026-10", 2161325],
          ["2026-11", 2405625],
        ],
        notes: ["30 Kasım'da 2.594 lead açıktı."],
      },
    },
    ...["marketing", "finance"].map((agent, i) => ({
      type: "data-evidence",
      id: `document-${i}`,
      data: {
        id: `document-${i}`,
        agent,
        kind: "document",
        document: "strategy",
        text: "# Hedefler\n\n- Asgari nakit rezervi 5 milyon TL.",
        notes: [],
      },
    })),
    ...charts,
    ...text("b", ANSWER),
    ...END,
  ]);
