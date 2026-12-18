import { createApplication } from "./application.js";

async function main() {
  const port = Number(process.env.PORT ?? "4000");
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }

  const app = await createApplication();
  app.enableShutdownHooks();
  await app.listen(port, process.env.API_BIND === "pod" ? "0.0.0.0" : "127.0.0.1");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
