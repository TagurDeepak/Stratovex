import { Module } from "@nestjs/common";
import { EmbeddedRelay } from "./stream.js";
import { Operations } from "./operations.js";
import { Automations } from "./automations.js";
import { Exchange } from "./exchange.js";
import { Research } from "./research.js";
import { Solana, SolanaIndex } from "./solana.js";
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
    Solana,
    Research,
    Exchange,
    Automations,
    Operations,
  ],
  providers: [Markets, Queue, SolanaIndex, EmbeddedRelay],
})
export class AppModule {}
