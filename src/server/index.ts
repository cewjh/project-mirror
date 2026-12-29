import { Hono } from "hono";
import { askRoutes } from "./answer/answer-question.ts";
import { chatRoutes } from "./chat-routes.ts";
import { type AppEnv, sessionRoutes } from "./session.ts";

const app = new Hono<AppEnv>();

app.route("/api", sessionRoutes);
app.route("/api", askRoutes);
app.route("/api", chatRoutes);

export { AnswerRunner } from "./answer/answer-runner.ts";
export default app;
