import { describe, expect, it } from "vitest";
import { MAX_ANSWER_LENGTH, MAX_HISTORY } from "../../src/server/config.ts";
import {
  buildHistory,
  failureText,
  formatCell,
  groupEvidence,
  isComplete,
  readAnswer,
  retryText,
  type ScreenPart,
  sourceLabel,
  splitAnswer,
  stepSummary,
} from "../../src/web/lib/answer.ts";

describe("splitAnswer", () => {
  it("separates the first paragraph, the intro, and the sections", () => {
    const split = splitAnswer(
      "Hayır.\n\nAyrıntı.\n\n## Gerekçe\nMetin\n\n## Karşı görüş\nBaşka",
      false,
    );
    expect(split.lead).toBe("Hayır.");
    expect(split.intro).toBe("Ayrıntı.");
    expect(split.sections.map((s) => s.heading)).toEqual(["Gerekçe", "Karşı görüş"]);
    expect(split.sections[0]?.markdown).toBe("## Gerekçe\nMetin");
  });

  it("works without any heading", () => {
    expect(splitAnswer("Kasım'da 1.198 satış oldu.", false)).toMatchObject({
      lead: "Kasım'da 1.198 satış oldu.",
      intro: "",
      sections: [],
    });
  });

  it("has no first paragraph when the text starts with a heading or a table", () => {
    expect(splitAnswer("## Kural tabanlı rapor\n\nMetin", false).lead).toBe("");
    expect(splitAnswer("| a |\n|---|\n| 1 |", false).lead).toBe("");
  });

  it("ends the first paragraph at a list, but keeps bold text", () => {
    const split = splitAnswer("**Hayır.** Çünkü:\n- bir", false);
    expect(split.lead).toBe("**Hayır.** Çünkü:");
    expect(split.intro).toBe("- bir");
  });

  it("holds the first paragraph back until it is over", () => {
    expect(splitAnswer("Hayır. Bütçeyi", true).leadReady).toBe(false);
    expect(splitAnswer("Hayır.\n", true).leadReady).toBe(false);
    expect(splitAnswer("Hayır.\n\nSon", true).leadReady).toBe(true);
    expect(splitAnswer("Hayır.\n\n## Gerekçe\n", true).leadReady).toBe(true);
  });

  it("drops a half-written heading while streaming", () => {
    for (const tail of ["#", "##", "## Ger"]) {
      const split = splitAnswer(`Hayır.\n\n${tail}`, true);
      expect(split).toMatchObject({ lead: "Hayır.", intro: "", sections: [] });
    }
    expect(splitAnswer("", true)).toMatchObject({ lead: "", sections: [] });
  });
});

const step = (id: string, status: "running" | "done" | "failed", agent = "sales"): ScreenPart => ({
  type: "data-step",
  id,
  data: { id, agent, purpose: "p", status },
});

describe("readAnswer", () => {
  it("shows only the latest attempt and skips an invalid chart", () => {
    const view = readAnswer([
      { type: "data-attempt", data: { mode: "live", model: "a" } },
      { type: "text", text: "eski", state: "done" },
      { type: "data-attempt", data: { mode: "live", model: "b" } },
      { type: "text", text: "ara not", state: "done" },
      step("1", "done"),
      { type: "data-chart", data: { type: "bar", title: "x", bars: [] } },
      { type: "data-chart", data: { type: "bar", title: "y", bars: [{ label: "a", value: 0 }] } },
      { type: "text", text: "yeni", state: "done" },
      { type: "data-finished", data: true },
    ]);
    expect(view.text).toBe("yeni");
    expect(view.attempt?.model).toBe("b");
    expect(view.charts.map((c) => c.title)).toEqual(["y"]);
    expect(isComplete(view)).toBe(true);
  });

  it("is incomplete until the server finishes with a text", () => {
    const remark: ScreenPart = { type: "text", text: "Verilere bakıyorum.", state: "done" };
    // Stopped after a remark and a finished step: the remark is not the answer.
    expect(isComplete(readAnswer([remark, step("1", "done")]))).toBe(false);
    expect(isComplete(readAnswer([{ type: "data-finished", data: true }]))).toBe(false);
  });
});

describe("history and labels", () => {
  it("keeps the last pairs and cuts long answers", () => {
    const pairs = Array.from({ length: MAX_HISTORY + 2 }, (_, i) => ({
      question: `q${i}`,
      answer: "a".repeat(MAX_ANSWER_LENGTH + 1),
    }));
    const history = buildHistory(pairs);
    expect(history).toHaveLength(MAX_HISTORY);
    expect(history[0]?.question).toBe("q2");
    expect(history[0]?.answer).toHaveLength(MAX_ANSWER_LENGTH);
  });

  it("counts experts, steps, and failures", () => {
    const data = (id: string, agent: string, status: "done" | "failed") => ({
      id,
      agent,
      purpose: "p",
      status,
    });
    expect(stepSummary([data("1", "orchestrator", "done"), data("2", "sales", "failed")])).toBe(
      "1 uzman, 2 adım, 1 adım başarısız",
    );
    expect(stepSummary([data("1", "orchestrator", "done")])).toBe("1 adım");
    const again = {
      ...data("3", "sales", "failed"),
      tool: "run_query",
      followUp: { purpose: "p", status: "done" as const },
    };
    expect(stepSummary([again])).toBe("1 uzman, 1 adım, 1 sorgu yeniden denendi");
    expect(stepSummary([again, data("2", "sales", "failed")])).toBe(
      "1 uzman, 2 adım, 1 sorgu yeniden denendi, 1 adım başarısız",
    );
    const continued = {
      ...data("4", "sales", "failed"),
      tool: "run_query",
      continued: true as const,
    };
    expect(stepSummary([continued])).toBe("1 uzman, 1 adım, 1 sorgu hata verdi");
  });

  it("says what happened after a failed step", () => {
    const text = (tool: string, followUp?: "running" | "done" | "failed", running = false) =>
      failureText(
        {
          id: "1",
          agent: "sales",
          purpose: "p",
          status: "failed",
          tool,
          followUp: followUp && { purpose: "Satışı topluyor", status: followUp },
        },
        running,
      );
    expect(text("run_query", "done")).toBe(
      "Sorgu hata verdi. Uzman yeni sorguyla devam etti: Satışı topluyor",
    );
    expect(text("run_query", "failed")).toBe("Yeniden denendi, yine sonuç alınamadı.");
    expect(text("run_query")).toContain("eksik olabilir");
    // Stopped by the user while the new query was running.
    expect(text("run_query", "running")).toContain("eksik olabilir");
    expect(text("run_query", "running", true)).toBe("Sorgu hata verdi, uzman yeniden deniyor.");
    expect(text("run_query", undefined, true)).toBe("Sorgu hata verdi.");
    const step = {
      id: "1",
      agent: "sales",
      purpose: "p",
      status: "failed",
      tool: "run_query",
    } as const;
    expect(failureText({ ...step, continued: true }, false)).toBe(
      "Sorgu hata verdi. Uzman diğer sonuçlarla devam etti.",
    );
    expect(text("ask_expert")).toContain("diğer bilgilerle devam edildi");
    expect(text("show_chart")).toBe("Başarısız.");
  });

  it("says why a model call is tried again", () => {
    expect(retryText({ reason: "busy", attempt: 1 })).toBe("Model yoğun, yeniden deneniyor (1/3)");
    expect(retryText({ reason: "quota", attempt: 3 })).toBe(
      "İstek sınırına takıldı, yeniden deneniyor (3/3)",
    );
    expect(retryText({ reason: "interrupted" })).toBe(
      "Modelin yanıtı yarıda kesildi, yeniden deneniyor",
    );
    expect(retryText({ reason: "unknown" })).toBe("Modelden yanıt alınamadı, yeniden deneniyor");
  });

  it("names the reason when an expert ran out of retries", () => {
    const step = { id: "1", agent: "orchestrator", purpose: "p", tool: "ask_expert" };
    const text = (failure?: "busy" | "quota" | "unknown") =>
      failureText({ ...step, status: "failed", failure }, false);
    expect(text("busy")).toBe(
      "Model yoğun olduğu için uzmandan cevap alınamadı, diğer bilgilerle devam edildi.",
    );
    expect(text("quota")).toContain("İstek sınırı dolduğu için");
    // Nothing is guessed.
    expect(text("unknown")).toBe(text());
  });

  it("keeps the coordinator's retry only until a call works again", () => {
    const part = (retry: object | null) =>
      ({ type: "data-retry", id: "retry", data: { retry } }) as ScreenPart;
    const waiting = { reason: "busy", attempt: 1 };
    expect(readAnswer([part(waiting)]).retry).toEqual(waiting);
    expect(readAnswer([part(null)]).retry).toBeNull();
    // A new attempt starts clean.
    const next = { type: "data-attempt", data: { mode: "rules", model: null } } as ScreenPart;
    expect(readAnswer([part(waiting), next]).retry).toBeNull();
  });

  it("names the source of an answer", () => {
    expect(sourceLabel({ mode: "rules", model: null })).toBe("Kural tabanlı rapor");
    expect(sourceLabel({ mode: "simulation", model: null })).toBe("Kural tabanlı simülasyon");
    expect(sourceLabel({ mode: "live", model: "m" })).toBe("Canlı · m");
  });
});

describe("evidence", () => {
  const query = { id: "1", agent: "sales", kind: "query" as const, sql: "SELECT 1", notes: [] };
  const report = { agent: "sales", kind: "document" as const, document: "strategy", notes: [] };

  it("groups by department and counts a document once", () => {
    const { groups, summary } = groupEvidence([
      query,
      { ...query, id: "2", agent: "finance" },
      { ...report, id: "3" },
      { ...report, id: "4", agent: "finance" },
    ]);
    expect(summary).toBe("2 sorgu, 1 belge");
    expect(groups.map(([agent, items]) => [agent, items.map((item) => item.id)])).toEqual([
      ["sales", ["1", "3"]],
      ["finance", ["2"]],
    ]);
  });

  it("leaves out what was not used", () => {
    expect(groupEvidence([query]).summary).toBe("1 sorgu");
  });

  it("writes cells the Turkish way, but leaves years and text alone", () => {
    expect(formatCell(8775, "leads")).toBe("8.775");
    expect(formatCell(0.0975, "share")).toBe("0,0975");
    expect(formatCell(2026, "year")).toBe("2026");
    expect(formatCell("2026-11", "month")).toBe("2026-11");
    expect(formatCell(null, "leads")).toBe("–");
  });
});
