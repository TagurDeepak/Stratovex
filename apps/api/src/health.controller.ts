import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { pool, handles } from "./identity.js";

@Controller("health")
export class HealthController {
  @Get("login")
  login() {
    return {handles};
  }
  @Get("ready")
  async ready() {
    try {
      const result = await pool.query({
        text: "SELECT 1 FROM schema_versions WHERE version=11",
      });
      if (!result.rowCount) throw Error();
      return { status: "ready" };
    } catch {
      throw new ServiceUnavailableException(
        "Database or migration unavailable",
      );
    }
  }
  @Get()
  getHealth() {
    return { status: "ok" };
  }
}
