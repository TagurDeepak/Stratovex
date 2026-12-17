import { Module } from "@nestjs/common";
import { HealthController } from "./health.controller.js";

import { Workspaces } from "./workspaces.js";
import { MarketController, Markets } from "./markets.js";
@Module({
  controllers: [HealthController, Workspaces, MarketController],
  providers: [Markets],
})
export class AppModule {}
