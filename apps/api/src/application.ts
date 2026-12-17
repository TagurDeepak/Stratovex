import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module.js";

export async function createApplication() {
  const app = await NestFactory.create(AppModule, { logger: ["log", "warn", "error"] });
  app.getHttpAdapter().getInstance().disable("x-powered-by");
  app.setGlobalPrefix("v1");
  return app;
}
