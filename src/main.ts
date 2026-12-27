import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.ts";
import { startHttpServer } from "./http.ts";
import { createRuntime } from "./runtime.ts";
import { createServer } from "./server.ts";

async function main(): Promise<void> {
  const config = loadConfig();
  const runtime = await createRuntime(config);
  let http: Awaited<ReturnType<typeof startHttpServer>> | undefined;
  let mcpServer: ReturnType<typeof createServer> | undefined;

  if (process.argv.includes("--stdio")) {
    mcpServer = createServer(runtime, "local:stdio");
    await mcpServer.connect(new StdioServerTransport());
    runtime.logger.info("stdio_server_started");
  } else {
    http = await startHttpServer(runtime);
  }

  let closing = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (closing) return;
    closing = true;
    runtime.logger.info("shutdown_started", { signal });
    await http?.close().catch((error: unknown) => {
      runtime.logger.error("http_shutdown_failed", {
        message: error instanceof Error ? error.message : String(error)
      });
    });
    await mcpServer?.close().catch(() => undefined);
    await runtime.close();
  };

  process.once("SIGINT", () => void shutdown("SIGINT").then(() => process.exit(0)));
  process.once("SIGTERM", () => void shutdown("SIGTERM").then(() => process.exit(0)));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
});
