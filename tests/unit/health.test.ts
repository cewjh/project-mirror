import { expect, test } from "vitest";
import app from "../../src/server/index.ts";

test("the health route answers", async () => {
  const response = await app.request("/api/health");
  expect(await response.json()).toEqual({ ok: true });
});
