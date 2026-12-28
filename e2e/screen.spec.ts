import { expect, type Page, test } from "@playwright/test";
import { attempt, liveAnswer, mockSession, sse, step, text } from "./mocks.ts";

const BUDGET = "Aralık 2026'da pazarlama bütçesini %30 artırmalı mıyız?";
const CASH = "Aralık sonunda nakit, asgari rezervin altına iner mi?";
const ask = (page: Page, question: string) => page.getByRole("button", { name: question }).click();
const askFree = async (page: Page, question: string) => {
  await page.locator(".ask input").fill(question);
  await page.getByRole("button", { name: "Sor", exact: true }).click();
};
const noSidewaysScroll = async (page: Page) =>
  expect(
    await page.evaluate("document.documentElement.scrollWidth - innerWidth"),
  ).toBeLessThanOrEqual(0);

test("simulated budget answer, evidence, and user switch without a model key", async ({ page }) => {
  await page.goto("/");
  // Guard: this server must not hold a model key.
  const session = await (await page.request.get("/api/session")).json();
  expect(session.freeTextEnabled).toBe(false);
  await expect(page.getByLabel("Sorunuz")).toBeDisabled();
  await expect(page.getByRole("button", { name: CASH })).toBeVisible();
  await expect(page.getByText("sistemdeki tüm verileri görebilirsiniz")).toBeVisible();
  await expect(page.locator(".locked")).toHaveCount(0);

  await ask(page, BUDGET);
  // The steps arrive one after another, before the answer.
  await expect(page.locator(".steps li").first()).toBeVisible();
  await expect(page.locator(".rec")).toHaveCount(0);
  await expect(page.locator(".rec")).toContainText("Hayır, bütçeyi %30 artırmayın.");
  await expect(page.locator(".source b")).toHaveText("Kural tabanlı simülasyon");
  await expect(page.getByText("Bu cevapta yapay zekâ kullanılmadı.")).toBeVisible();
  for (const title of [
    "Aralık için üç seçenek",
    "Kasım satışı için iki rakam var",
    "Satış neden artmamış olabilir?",
    "Ne yapılmalı?",
    "Kararı kim verir?",
  ]) {
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
  }
  await page.getByText("6 uzman, 23 adım").click();
  await expect(page.locator(".steps").getByText("Finans uzmanı").first()).toBeVisible();
  await expect(page.locator(".ev summary:visible")).toHaveCount(1);
  await page.getByText("Kaynaklar: 9 sorgu, 5 belge").click();
  await page.locator(".ev").getByText("Satış sonuçlarını aylara göre okuyor").click();
  await expect(page.locator(".ev td:visible").first()).toBeVisible();
  await expect(page.locator(".ev pre").first()).toBeHidden();
  await page.getByText("Sorguyu göster").locator("visible=true").first().click();
  await expect(page.locator(".ev pre:visible")).toContainText("SELECT");

  await page.setViewportSize({ width: 390, height: 844 });
  await noSidewaysScroll(page);
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.getByLabel("Kullanıcı").focus();
  await page.getByLabel("Kullanıcı").selectOption("calisan");
  await expect(page.getByRole("heading", { name: "Hangi kararı değerlendirelim?" })).toBeVisible();
  await expect(page.getByText("Aralık için üç seçenek")).toHaveCount(0);
  await expect(page.getByLabel("Kullanıcı")).toBeFocused();
  await expect(page.getByRole("button", { name: CASH })).toHaveCount(0);
  await expect(
    page.getByText("finans verilerini ve yönetim toplantı notlarını göremezsiniz"),
  ).toBeVisible();
  await expect(page.locator(".locked")).toHaveText(`${CASH} Finans yetkisi gerekir`);
  await page.setViewportSize({ width: 390, height: 844 });
  await noSidewaysScroll(page);
  await page.setViewportSize({ width: 1280, height: 720 });

  await ask(page, BUDGET);
  await expect(page.locator(".rec")).toContainText("Görebildiğiniz verilere göre hayır");
  await expect(page.locator(".source b")).toHaveText("Kural tabanlı simülasyon");
  await expect(page.getByRole("heading", { name: "Aralık için üç seçenek" })).toBeVisible();
  await expect(page.getByText("Finans kontrolleri bu kullanıcıya görünmüyor")).toBeVisible();
  // The strategy document, open to everyone, names the limit; no table may show a figure for it.
  await expect(page.getByRole("columnheader", { name: /Ay sonu nakit/ })).toHaveCount(0);
  await expect(page.getByText("5 uzman, 19 adım")).toBeVisible();
  await page.getByText("Kaynaklar: 8 sorgu, 3 belge").click();
  await expect(page.locator(".ev").getByRole("heading", { name: "Finans uzmanı" })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await noSidewaysScroll(page);
});

test("a short answer stands above the rule reports without a model key", async ({ page }) => {
  await page.goto("/");
  for (const [question, headline, charts] of [
    ["Satış ekibi Aralık'ta kaç lead'e yetişebilir?", "en fazla 15.800 lead", 1],
    [CASH, "Hayır, mevcut bütçeyle Aralık sonunda 5,41 milyon TL kalır", 2],
  ] as const) {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/");
    await ask(page, question);
    await expect(page.locator(".rec")).toContainText(headline);
    await expect(page.locator(".source b")).toHaveText("Kural tabanlı rapor");
    await expect(page.getByText("Bu cevapta yapay zekâ kullanılmadı.")).toBeVisible();
    await expect(page.locator(".block > h2").filter({ hasText: /nakit,|yanıt oranı/ })).toHaveCount(
      charts,
    );
    for (const title of ["Gerekçe", "Rakamlar", "Kontrol edilmeyenler"]) {
      await expect(page.getByRole("heading", { name: title })).toBeVisible();
    }
    // The report's own tables, under "Rakamlar".
    await expect(page.locator("article .block table:visible").first()).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await noSidewaysScroll(page);
  }
});

test("login: wrong code, too many attempts, then success", async ({ page }) => {
  let loggedIn = false;
  await page.route("**/api/session", (route) =>
    loggedIn ? route.fallback() : route.fulfill({ status: 401, json: {} }),
  );
  const statuses = [401, 429, 200];
  await page.route("**/api/login", (route) => {
    const status = statuses.shift() ?? 200;
    loggedIn = status === 200;
    return route.fulfill({ status, json: {} });
  });
  // The dev server hands out the cookie on the first real request.
  await page.goto("/");
  await expect(page.getByText("hataları inceleyebilmek için kaydedilir")).toBeVisible();
  const code = page.getByLabel("Erişim kodu");
  await code.fill("yanlis");
  await page.getByRole("button", { name: "Gir" }).click();
  await expect(page.getByRole("alert")).toContainText("Erişim kodu yanlış");
  await page.getByRole("button", { name: "Gir" }).click();
  await expect(page.getByRole("alert")).toContainText("Yarın tekrar deneyin");
  await page.getByRole("button", { name: "Gir" }).click();
  await expect(page.getByRole("heading", { name: "Hangi kararı değerlendirelim?" })).toBeVisible();
});

test("live answer: latest attempt, six charts, history", async ({ page }) => {
  await mockSession(page);
  const bodies: Record<string, unknown>[] = [];
  await page.route("**/api/ask", (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill(liveAnswer());
  });
  await page.goto("/");
  await askFree(page, "Bütçeyi artıralım mı?");

  await expect(page.locator(".rec")).toHaveText(
    "Hayır. Bütçeyi artırmayın, önce gelen lead'leri satışa çevirin.",
  );
  await expect(page.getByText("BU METİN GÖRÜNMEMELİ")).toHaveCount(0);
  await expect(page.locator(".source b")).toContainText("Canlı · ikinci-model");
  for (const title of [
    "Lead arttı, satış değişmedi",
    "Kanallara göre katkı",
    "Aylık görünüm",
    "%30 artışta ay sonu nakit",
    "Kasım satışı için iki rakam var",
    "Satış neden artmadı",
    "Gerekçe",
  ]) {
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
  }
  await expect(page.getByText("Sınır sağlanmıyor")).toBeVisible();
  await expect(page.getByText("Esas alınan", { exact: true })).toBeVisible();
  await expect(page.getByText("şüpheli")).toBeVisible();
  // No link and no image comes out of the answer text.
  await expect(page.locator("article a, article img")).toHaveCount(0);

  const chart = page.getByRole("img", { name: /Lead arttı/ });
  await chart.focus();
  await expect(page.locator(".chart .tip")).toContainText("15.031");
  await chart.press("ArrowLeft");
  await expect(page.locator(".chart .tip")).toContainText("12.006");
  await page.getByText("Tablo olarak göster").first().click();
  await expect(page.getByRole("cell", { name: "12.006" })).toBeVisible();

  await page.getByText("Kaynaklar: 1 sorgu, 1 belge").click();
  await page.locator(".ev").getByText("Harcama ve lead sayısını aylara göre topluyor").click();
  await expect(page.locator(".ev").getByRole("cell", { name: "2.405.625" })).toBeVisible();
  await page.locator(".ev").getByText("Strateji").first().click();
  await expect(page.getByText("Asgari nakit rezervi 5 milyon TL.")).toBeVisible();

  await askFree(page, "Peki %15 artırsak?");
  await expect(page.getByRole("heading", { level: 1, name: "Peki %15 artırsak?" })).toBeVisible();
  expect(bodies[0]).toEqual({ question: "Bütçeyi artıralım mı?", history: [] });
  expect(Object.keys(bodies[1] ?? {}).sort()).toEqual(["history", "question"]);
  expect((bodies[1] as { history: { question: string }[] }).history.map((h) => h.question)).toEqual(
    ["Bütçeyi artıralım mı?"],
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await noSidewaysScroll(page);
  await page.getByText("Tüm cevabı göster").click();
  await noSidewaysScroll(page);
});

test("a failed step says what was done next", async ({ page }) => {
  await mockSession(page);
  const followUp = { purpose: "Lead sayısını düzeltilmiş sorguyla topluyor", status: "done" };
  await page.route("**/api/ask", (route) =>
    route.fulfill(
      sse([
        attempt("live", "m"),
        step("step-1", "marketing", "Lead sayısını topluyor", "failed", {
          tool: "run_query",
          followUp,
        }),
        step("step-2", "marketing", followUp.purpose),
        step("step-3", "sales", "Satışı topluyor", "failed", { tool: "run_query" }),
        step("step-4", "sales", "İadeleri topluyor", "failed", {
          tool: "run_query",
          continued: true,
        }),
        ...text("a", "Tam cevap."),
        { type: "finish" },
      ]),
    ),
  );
  await page.goto("/");
  await askFree(page, "Lead arttı mı?");
  await page
    .getByText("2 uzman, 4 adım, 1 sorgu yeniden denendi, 1 sorgu hata verdi, 1 adım başarısız")
    .click();
  await expect(
    page.getByText(`Sorgu hata verdi. Uzman yeni sorguyla devam etti: ${followUp.purpose}`),
  ).toBeVisible();
  await expect(page.getByText("bu bilgi cevapta eksik olabilir")).toBeVisible();
  await expect(page.getByText("Uzman diğer sonuçlarla devam etti.")).toBeVisible();
});

test("a retry is shown while it lasts and leaves nothing behind", async ({ page }) => {
  await mockSession(page);
  // The answer stays open, so that each state can be seen while the question runs.
  await page.addInitScript(() => {
    const original = globalThis.fetch;
    const encoder = new TextEncoder();
    let open: ReadableStreamDefaultController<Uint8Array>;
    const send = (chunks: object[]) => {
      for (const chunk of chunks)
        open.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
    };
    Object.assign(globalThis, { send, end: () => open.close() });
    globalThis.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.endsWith("/api/ask")) return original(input, init);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          open = controller;
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    };
  });
  const send = (...chunks: object[]) =>
    page.evaluate(
      (all) => (globalThis as unknown as { send(chunks: object[]): void }).send(all),
      chunks,
    );
  const expert = (status: string, more = {}) =>
    step("step-1", "orchestrator", "Satışı soruyor", status, { tool: "ask_expert", ...more });
  const retry = (value: object | null, more = {}) => ({
    type: "data-retry",
    id: "retry",
    data: { retry: value, ...more },
  });
  const waiting = page.getByText("yeniden deneniyor");

  await page.goto("/");
  await askFree(page, "Satış arttı mı?");
  await expect(page.getByText("Soru inceleniyor…")).toBeVisible();

  await send({ type: "start" }, attempt("live", "m"), retry({ reason: "quota", attempt: 1 }));
  await expect(waiting).toHaveText("İstek sınırına takıldı, yeniden deneniyor (1/3)");
  await send(retry(null), expert("running", { retry: { reason: "busy", attempt: 2 } }));
  await expect(page.locator(".steps li")).toContainText("Model yoğun, yeniden deneniyor (2/3)");
  await expect(waiting).toHaveCount(1);
  await send(expert("running"));
  await expect(waiting).toHaveCount(0);
  await expect(page.getByText("Cevap hazırlanıyor…")).toHaveCount(0);
  await send(expert("done"));
  await expect(page.getByText("Cevap hazırlanıyor…")).toBeVisible();

  // A text that breaks off is taken away until the new one comes.
  await send(...text("a", "Yarım kalan cevap.\n\nDevamı").slice(0, 2));
  await expect(page.locator(".rec")).toHaveText("Yarım kalan cevap.");
  // A text that did not break stays, with the retry below it.
  await send(retry({ reason: "server", attempt: 1 }));
  await expect(waiting).toHaveText("Model servisi hata verdi, yeniden deneniyor (1/3)");
  await expect(page.locator(".rec")).toHaveText("Yarım kalan cevap.");
  await send(retry({ reason: "interrupted" }, { broken: true }));
  await expect(waiting).toHaveText("Modelin yanıtı yarıda kesildi, yeniden deneniyor");
  await expect(page.locator(".rec")).toHaveCount(0);
  await send(retry(null), { type: "text-end", id: "a" }, ...text("b", "Tam cevap."), {
    type: "finish",
  });
  await page.evaluate(() => (globalThis as unknown as { end(): void }).end());

  await expect(page.locator(".rec")).toHaveText("Tam cevap.");
  await expect(waiting).toHaveCount(0);
  await expect(page.getByText("1 adım", { exact: true })).toBeVisible();
});

test("data that the user may not see is named right below the headline", async ({ page }) => {
  await mockSession(page);
  await page.route("**/api/ask", (route) =>
    route.fulfill(
      sse([
        attempt("live", "m"),
        {
          type: "data-hidden",
          id: "hidden-finance",
          data: { area: "finance", unchecked: "nakit ve kârlılık" },
        },
        ...text("a", "Hayır, artırmayın.\n\n## Gerekçe\nKapasite yetmiyor."),
        { type: "finish" },
      ]),
    ),
  );
  await page.goto("/");
  await askFree(page, "Bütçeyi artıralım mı?");
  await expect(page.locator(".rec + .note")).toHaveText(
    "Finans verileri bu kullanıcıya kapalı. Kontrol edilemeyen: nakit ve kârlılık.",
  );
});

for (const [mode, label] of [
  ["simulation", "Kural tabanlı simülasyon"],
  ["rules", "Kural tabanlı rapor"],
] as const) {
  test(`a ready question answered in mode ${mode} is left out of the history`, async ({ page }) => {
    await mockSession(page);
    const bodies: { history: unknown[] }[] = [];
    await page.route("**/api/ask", (route) => {
      bodies.push(route.request().postDataJSON());
      const shown = bodies.length === 1 ? attempt(mode, "m") : attempt("live", "m");
      return route.fulfill(sse([shown, ...text("a", "Tam cevap."), { type: "finish" }]));
    });
    await page.goto("/");
    await ask(page, BUDGET);
    await expect(page.locator(".source b")).toHaveText(label);
    await askFree(page, "Soru iki");
    await expect(page.getByRole("heading", { level: 1, name: "Soru iki" })).toBeVisible();
    await expect.poll(() => bodies.length).toBe(2);
    expect(bodies[1]?.history).toEqual([]);
  });
}

test("a stream error is marked and left out of the history", async ({ page }) => {
  await mockSession(page);
  const bodies: { history: unknown[] }[] = [];
  await page.route("**/api/ask", (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill(
      bodies.length === 1
        ? sse([
            attempt("live", "m"),
            step("step-1", "sales", "Satışı okuyor"),
            { type: "text-start", id: "a" },
            { type: "text-delta", id: "a", delta: "Yarım ilk paragraf.\n\nDevamı" },
            { type: "error", errorText: "x" },
          ])
        : sse([attempt("live", "m"), ...text("a", "Tam cevap."), { type: "finish" }]),
    );
  });
  await page.goto("/");
  await askFree(page, "Soru bir");
  await expect(page.getByRole("alert")).toContainText("Yanıt tamamlanamadı");
  await expect(page.getByRole("alert")).toContainText("yarım kaldı");
  await askFree(page, "Soru iki");
  await expect(page.locator(".rec")).toHaveText("Tam cevap.");
  expect(bodies[1]?.history).toEqual([]);
});

test("retry replaces the unfinished turn, and a lost session returns to login", async ({
  page,
}) => {
  await mockSession(page);
  const statuses = [500, 200, 401];
  await page.route("**/api/ask", (route) => {
    const status = statuses.shift();
    return route.fulfill(
      status === 200
        ? sse([attempt("live", "m"), ...text("a", "Tam cevap."), { type: "finish" }])
        : { status, json: {} },
    );
  });
  await page.goto("/");
  await askFree(page, "Soru bir");
  await page.getByRole("button", { name: "Tekrar dene" }).click();
  await expect(page.locator(".rec")).toHaveText("Tam cevap.");
  await expect(page.locator("article")).toHaveCount(1);
  await askFree(page, "Soru iki");
  await expect(page.getByLabel("Erişim kodu")).toBeVisible();
});

test("stop, and a user switch during a running answer", async ({ page }) => {
  await mockSession(page);
  await page.route("**/api/user", (route) => route.fulfill({ json: {} }));
  // Never answered, so the question stays running.
  await page.route("**/api/ask", () => {});
  await page.goto("/");
  await askFree(page, "Bekleyen soru");
  await page.getByRole("button", { name: "Durdur" }).click();
  await expect(page.getByRole("alert")).toContainText("Yanıtı durdurdunuz");

  await askFree(page, "İkinci soru");
  await expect(page.getByRole("button", { name: "Durdur" })).toBeVisible();
  await page.getByLabel("Kullanıcı").selectOption("finans");
  await expect(page.getByRole("heading", { name: "Hangi kararı değerlendirelim?" })).toBeVisible();
  await expect(page.getByText("İkinci soru")).toHaveCount(0);
});
