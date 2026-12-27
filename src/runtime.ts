import type { AppConfig } from "./config.ts";
import { Logger } from "./logger.ts";
import { FormService } from "./service.ts";
import { FileFormStore } from "./storage/file.ts";
import { MemoryFormStore } from "./storage/memory.ts";
import type { FormStore } from "./storage/store.ts";
import { WidgetDocument } from "./widget-document.ts";

export interface AppRuntime {
  config: AppConfig;
  logger: Logger;
  store: FormStore;
  forms: FormService;
  widget: WidgetDocument;
  close(): Promise<void>;
}

export async function createRuntime(config: AppConfig): Promise<AppRuntime> {
  const logger = new Logger("form-relay", config.logAnswers);
  const store: FormStore =
    config.storageMode === "memory"
      ? new MemoryFormStore()
      : new FileFormStore(config.dataDirectory);
  await store.initialize();
  const initialPrune = await store.prune();
  if (initialPrune.sessions || initialPrune.responses) {
    logger.info("store_pruned", { ...initialPrune, reason: "startup" });
  }

  const forms = new FormService(store, logger, {
    sessionTtlMs: config.sessionTtlMs,
    responseTtlMs: config.responseTtlMs,
    rateLimitWindowMs: config.principalRateLimitWindowMs,
    rateLimitMaxCost: config.principalRateLimitMaxCost
  });
  const widget = new WidgetDocument(config);
  const pruneTimer = setInterval(() => {
    void store
      .prune()
      .then((result) => {
        if (result.sessions || result.responses) {
          logger.info("store_pruned", result);
        }
      })
      .catch((error: unknown) => {
        logger.error("store_prune_failed", {
          message: error instanceof Error ? error.message : String(error)
        });
      });
  }, config.pruneIntervalMs);
  pruneTimer.unref();

  logger.info("runtime_initialized", {
    environment: config.environment,
    storageMode: config.storageMode,
    dataDirectory: config.storageMode === "file" ? config.dataDirectory : undefined,
    pruneIntervalMs: config.pruneIntervalMs,
    principalRateLimitWindowMs: config.principalRateLimitWindowMs,
    principalRateLimitMaxCost: config.principalRateLimitMaxCost
  });

  return {
    config,
    logger,
    store,
    forms,
    widget,
    async close(): Promise<void> {
      clearInterval(pruneTimer);
      await store.close();
      logger.info("runtime_closed");
    }
  };
}
