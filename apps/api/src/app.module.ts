import { Module } from "@nestjs/common";
import { Backtests, Queue } from "./backtests.js";
import { Paper } from "./paper.js";
import { Strategies } from "./strategies.js";
import { HealthController } from "./health.controller.js";

import { Workspaces } from "./workspaces.js";
import { MarketController, Markets } from "./markets.js";
@Module({
  controllers: [
    HealthController,
    Workspaces,
    MarketController,
    Paper,
    Strategies,
    Backtests,
  ],
  providers: [Markets, Queue],
})
export class AppModule {}
