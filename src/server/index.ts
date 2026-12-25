import { Hono } from "hono";
import { type AppEnv, sessionRoutes } from "./session.ts";

const app = new Hono<AppEnv>();

app.route("/api", sessionRoutes);

export default app;
