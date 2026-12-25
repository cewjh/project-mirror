import { z } from "zod";

const option = z.object({ id: z.string(), name: z.string() });
const sessionSchema = z.object({
  user: option,
  users: z.array(option),
  readyQuestions: z.array(z.object({ id: z.string(), text: z.string() })),
  freeTextEnabled: z.boolean(),
});

export type Session = z.infer<typeof sessionSchema>;

export type Loaded =
  | { status: "ready"; session: Session }
  | { status: "loading" | "login" | "unconfigured" | "offline" };

export async function loadSession(): Promise<Loaded> {
  try {
    const response = await fetch("/api/session");
    if (response.status === 401) return { status: "login" };
    if (response.status === 503) return { status: "unconfigured" };
    if (!response.ok) return { status: "offline" };
    return { status: "ready", session: sessionSchema.parse(await response.json()) };
  } catch {
    return { status: "offline" };
  }
}

export const post = (path: string, body: unknown) =>
  fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
