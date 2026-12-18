import { Module } from "@nestjs/common";
import { Paper } from "./paper.js";
import { Strategies } from "./strategies.js";
import { HealthController } from "./health.controller.js";

import { Workspaces } from "./workspaces.js";
import { MarketController, Markets } from "./markets.js";
@Module({
  controllers: [HealthController, Workspaces, MarketController, Paper, Strategies],
  providers: [Markets],
})
export class AppModule {}
