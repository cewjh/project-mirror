// Saved chats against the real local server, which has no model key.
import { expect, type Page, test } from "@playwright/test";
import { attempt, END, mockSession, sse, text } from "./mocks.ts";

const BUDGET = "Aralık 2026'da pazarlama bütçesini %30 artırmalı mıyız?";
const SALES = "Kasım'da kaç satış oldu?";
const START = "Hangi kararı değerlendirelim?";
const ask = (page: Page, question: string) =>
  page.locator(".ready").getByRole("button", { name: question }).click();
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name });
const list = (page: Page) => page.getByRole("region", { name: "Önceki sohbetler" });
const noSidewaysScroll = async (page: Page) =>
  expect(
    await page.evaluate("document.documentElement.scrollWidth - innerWidth"),
  ).toBeLessThanOrEqual(0);

test("a reload in the middle of an answer ends with the answer", async ({ page }) => {
  await page.goto("/");
  await ask(page, BUDGET);
  await expect(page.locator(".steps li").first()).toBeVisible();
  await expect(page).toHaveURL(/\/chat\/[\da-f-]{36}$/);
  await page.reload();
  await expect(page.getByText("Cevap hazırlanıyor. Hazır olunca")).toBeVisible();
  await expect(page.getByRole("button", { name: "Durdur" })).toBeVisible();
  await expect(page.locator(".rec")).toContainText("Hayır, bütçeyi %30 artırmayın.");
  await expect(page.locator(".source b")).toHaveText("Kural tabanlı simülasyon");
  await expect(page.getByText("6 uzman, 23 adım")).toBeVisible();
});

test("a question can be stopped after a reload", async ({ page }) => {
  await page.goto("/");
  await ask(page, BUDGET);
  await expect(page.locator(".steps li").first()).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Durdur" }).click();
  await expect(page.getByRole("alert")).toContainText("Yanıtı durdurdunuz");
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Yanıtı durdurdunuz");
  await page.getByRole("button", { name: "Tekrar dene" }).click();
  await expect(page.locator(".rec")).toContainText("Hayır, bütçeyi %30 artırmayın.");
  await expect(page.locator("article")).toHaveCount(1);
});

test("a chat keeps its owner when a session answer comes late", async ({ page }) => {
  // The dev server starts a session for every request without a cookie, so a second one at the
  // start of the page would replace the session that owns the chat.
  let count = 0;
  await page.route("**/api/session", async (route) => {
    const second = ++count === 2;
    const response = await route.fetch();
    if (second) await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.fulfill({ response });
  });
  await page.goto("/");
  await ask(page, SALES);
  await expect(page.locator(".rec")).toBeVisible();
  await page.waitForTimeout(1200);
  await page.reload();
  await expect(page.locator(".rec")).toContainText("1.198");
});

test("earlier chats: list, open, back, delete, and other users", async ({ page }) => {
  await page.goto("/");
  await expect(heading(page, START)).toBeVisible();
  await expect(list(page)).toHaveCount(0);
  await ask(page, SALES);
  await expect(page.locator(".rec")).toBeVisible();
  const address = page.url();

  await page.getByRole("button", { name: "Yeni sohbet" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("button", { name: "Yeni sohbet" })).toHaveCount(0);
  await expect(list(page).getByRole("listitem")).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await noSidewaysScroll(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await list(page).getByRole("button", { name: SALES }).first().click();
  await expect(page).toHaveURL(address);
  await expect(page.locator(".rec")).toContainText("1.198");
  await page.setViewportSize({ width: 360, height: 780 });
  await noSidewaysScroll(page);
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.goBack();
  await expect(heading(page, START)).toBeVisible();
  await page.goForward();
  await expect(heading(page, SALES)).toBeVisible();

  // The same address as another user, in the same browser.
  await page.getByLabel("Kullanıcı").selectOption("finans");
  await expect(heading(page, START)).toBeVisible();
  await expect(list(page)).toHaveCount(0);
  await page.goto(address);
  await expect(heading(page, "Sohbet bulunamadı")).toBeVisible();
  await page.getByLabel("Kullanıcı").selectOption("yonetim");

  await list(page)
    .getByRole("button", { name: `Sil: ${SALES}` })
    .click();
  await list(page).getByRole("button", { name: "Vazgeç" }).click();
  await list(page)
    .getByRole("button", { name: `Sil: ${SALES}` })
    .click();
  await list(page)
    .getByRole("button", { name: `Silmeyi onayla: ${SALES}` })
    .click();
  await expect(list(page)).toHaveCount(0);
  await page.goto(address);
  await expect(heading(page, "Sohbet bulunamadı")).toBeVisible();
  await page.locator("main").getByRole("button", { name: "Yeni sohbet" }).click();
  await expect(heading(page, START)).toBeVisible();
});

const saved = (more: object) => ({
  question: "Soru bir",
  questionId: null,
  status: "done",
  parts: [attempt("live", "m"), { type: "text", text: "Kayıtlı cevap." }, END[0]],
  ...more,
});

test("a broken connection is followed by the saved answer", async ({ page }) => {
  await mockSession(page);
  await page.route("**/api/ask", (route) =>
    route.fulfill(sse([attempt("live", "m"), ...text("a", "Yarım").slice(0, 2)])),
  );
  let polls = 0;
  await page.route("**/api/chats/*/turns/*", (route) => {
    const id = route.request().url().split("/").at(-1);
    // The network is still away at first.
    if (++polls === 1) return route.abort();
    const running = polls === 2;
    const turn = saved({ id, ...(running && { status: "running", parts: [] }) });
    return route.fulfill({ json: { turn } });
  });
  await page.goto("/");
  await page.locator(".ask input").fill("Soru bir");
  await page.getByRole("button", { name: "Sor", exact: true }).click();
  await expect(page.getByText("Cevap hazırlanıyor. Hazır olunca")).toBeVisible();
  await expect(page.locator(".rec")).toHaveText("Kayıtlı cevap.");
  expect(polls).toBe(3);
});

test("a chat that changed in another tab is loaded again", async ({ page }) => {
  await mockSession(page);
  await page.route("**/api/ask", (route) => route.fulfill({ status: 409, json: {} }));
  await page.route("**/api/chats/*", (route) =>
    route.fulfill({ json: { turns: [saved({ id: "a" })] } }),
  );
  await page.goto("/chat/some-chat");
  await expect(page.locator(".rec")).toHaveText("Kayıtlı cevap.");
  await page.unroute("**/api/chats/*");
  await page.route("**/api/chats/*", (route) =>
    route.fulfill({
      json: { turns: [saved({ id: "a" }), saved({ id: "b", question: "Diğer sekme" })] },
    }),
  );
  await page.locator(".ask input").fill("Soru iki");
  await page.getByRole("button", { name: "Sor", exact: true }).click();
  await expect(heading(page, "Diğer sekme")).toBeVisible();
  // The question was not asked, so it is not lost either.
  await expect(page.locator(".ask input")).toHaveValue("Soru iki");
});

test("another question after one that never reached the server starts the chat", async ({
  page,
}) => {
  await mockSession(page);
  const bodies: Record<string, unknown>[] = [];
  await page.route("**/api/ask", (route) => {
    bodies.push(route.request().postDataJSON());
    return bodies.length === 1
      ? route.abort()
      : route.fulfill(sse([attempt("live", "m"), ...text("a", "Tam cevap."), ...END]));
  });
  await page.goto("/");
  for (const question of ["Soru bir", "Soru iki", "Soru üç"]) {
    await page.locator(".ask input").fill(question);
    await page.getByRole("button", { name: "Sor", exact: true }).click();
    await expect(heading(page, question)).toBeVisible();
    await expect(page.getByRole("button", { name: "Durdur" })).toHaveCount(0);
  }
  await expect(page.locator(".rec:visible")).toHaveText("Tam cevap.");
  expect(bodies.map(({ newChat }) => newChat)).toEqual([true, true, false]);
});

test("a stop that comes after the end shows the finished answer", async ({ page }) => {
  await mockSession(page);
  await page.route("**/api/ask", () => {});
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/stop", async (route) => {
    await held;
    return route.fulfill({ json: {} });
  });
  await page.route("**/api/chats/*/turns/*", (route) =>
    route.fulfill({ json: { turn: saved({ id: route.request().url().split("/").at(-1) }) } }),
  );
  await page.goto("/");
  await page.locator(".ask input").fill("Soru bir");
  await page.getByRole("button", { name: "Sor", exact: true }).click();
  await page.getByRole("button", { name: "Durdur" }).click();
  // Nothing can be asked until the server has stopped, so no question gets lost.
  await expect(page.getByRole("button", { name: "Durduruluyor…" })).toBeDisabled();
  await expect(page.locator(".ask input")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Tekrar dene" })).toHaveCount(0);
  release();
  await expect(page.locator(".rec")).toHaveText("Kayıtlı cevap.");
  await expect(page.locator(".ask input")).toBeEnabled();
});

test("a lost session while waiting leads to the login", async ({ page }) => {
  await mockSession(page);
  await page.route("**/api/chats/*", (route) =>
    route.fulfill({ json: { turns: [saved({ id: "a", status: "running", parts: [] })] } }),
  );
  await page.route("**/api/chats/*/turns/*", (route) => route.fulfill({ status: 401, json: {} }));
  await page.goto("/chat/some-chat");
  await expect(page.getByLabel("Erişim kodu")).toBeVisible();
});
