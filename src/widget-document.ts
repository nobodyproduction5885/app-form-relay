import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AppConfig } from "./config.ts";

export const FORM_RESOURCE_URI = "ui://form-relay/form-v1.1.0.html";

export class WidgetDocument {
  private cached?: string;
  private readonly config: AppConfig;

  constructor(config: AppConfig) {
    this.config = config;
  }

  async read(): Promise<string> {
    if (this.cached && this.config.environment === "production") return this.cached;
    const candidates = [
      this.config.widgetHtmlPath,
      fileURLToPath(new URL("../widget/mcp-app.html", import.meta.url)),
      path.resolve(process.cwd(), "dist/widget/mcp-app.html")
    ].filter((candidate): candidate is string => Boolean(candidate));

    let lastError: unknown;
    for (const candidate of candidates) {
      try {
        const html = await readFile(candidate, "utf8");
        this.cached = html;
        return html;
      } catch (error) {
        lastError = error;
      }
    }
    throw new Error(
      `MCP App bundle not found. Run npm run build:widget first. ${
        lastError instanceof Error ? lastError.message : String(lastError)
      }`
    );
  }
}
