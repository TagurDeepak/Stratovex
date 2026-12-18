import "reflect-metadata";
import { telemetry } from "./telemetry.js";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";
import { Markets } from "./markets.js";
import { Research } from "./research.js";
import { identity } from "./identity.js";
import { toNodeHandler } from "better-auth/node";
import type { IncomingMessage, ServerResponse } from "node:http";

export async function createApplication() {
  const app = await NestFactory.create(AppModule, {
    logger: ["log", "warn", "error"],
  });
  app.getHttpAdapter().getInstance().disable("x-powered-by");
  app.use(telemetry);
  if (process.env.DATABASE_URL) {
    const handler = toNodeHandler(identity());
    app.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
      if (req.url?.startsWith("/api/auth/")) return handler(req, res);
      next();
    });
  }
  app.setGlobalPrefix("v1");
  app.get(Markets).attach(app.getHttpServer());
  app.get(Research).attach(app.getHttpServer());
  return app;
}
