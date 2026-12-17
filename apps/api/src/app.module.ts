import { Module } from "@nestjs/common";
import { HealthController } from "./health.controller.js";

import { Workspaces } from "./workspaces.js";
@Module({ controllers: [HealthController, Workspaces] })
export class AppModule {}
