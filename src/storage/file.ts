import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  CommitResponseResult,
  CreateSessionResult,
  DeleteResponseResult,
  FormResponse,
  FormSession
} from "../domain/types.ts";
import {
  cloneValue,
  commitResponseInState,
  createSessionInState,
  deleteResponseInState,
  emptyStoreState,
  pruneState,
  type FormStore,
  type StoreHealth,
  type StoreState
} from "./store.ts";

export class FileFormStore implements FormStore {
  private readonly filePath: string;
  private state: StoreState = emptyStoreState();
  private initialized = false;
  private queue: Promise<void> = Promise.resolve();

  constructor(dataDirectory: string, fileName = "form-relay-store.json") {
    this.filePath = path.join(dataDirectory, fileName);
  }

  async initialize(): Promise<void> {
    await this.withLock(async () => {
      await mkdir(path.dirname(this.filePath), { recursive: true });
      try {
        const raw = await readFile(this.filePath, "utf8");
        const parsed = JSON.parse(raw) as Partial<StoreState>;
        if (parsed.formatVersion !== 1) {
          throw new Error("Unsupported Form Relay store format.");
        }
        this.state = {
          formatVersion: 1,
          sessions: parsed.sessions ?? {},
          responses: parsed.responses ?? {},
          requestIndex: parsed.requestIndex ?? {},
          completionIndex: parsed.completionIndex ?? {}
        };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        this.state = emptyStoreState();
        await this.persist();
      }
      this.initialized = true;
    });
  }

  async createSession(principalId: string, session: FormSession): Promise<CreateSessionResult> {
    return this.withLock(async () => {
      this.assertInitialized();
      const pruned = pruneState(this.state);
      const result = createSessionInState(this.state, principalId, session);
      if (result.kind === "created" || pruned.sessions || pruned.responses) {
        await this.persist();
      }
      return result;
    });
  }

  async getSession(principalId: string, sessionId: string): Promise<FormSession | undefined> {
    return this.withLock(async () => {
      this.assertInitialized();
      const pruned = pruneState(this.state);
      if (pruned.sessions || pruned.responses) await this.persist();
      const session = this.state.sessions[`${principalId}:${sessionId}`];
      return session ? cloneValue(session) : undefined;
    });
  }

  async commitResponse(principalId: string, response: FormResponse): Promise<CommitResponseResult> {
    return this.withLock(async () => {
      this.assertInitialized();
      const pruned = pruneState(this.state);
      const result = commitResponseInState(this.state, principalId, response);
      if (
        result.kind === "created" ||
        result.kind === "existing" ||
        pruned.sessions ||
        pruned.responses
      ) {
        await this.persist();
      }
      return result;
    });
  }

  async getResponse(principalId: string, responseId: string): Promise<FormResponse | undefined> {
    return this.withLock(async () => {
      this.assertInitialized();
      const pruned = pruneState(this.state);
      if (pruned.sessions || pruned.responses) await this.persist();
      const response = this.state.responses[`${principalId}:${responseId}`] ??
        Object.values(this.state.responses).find(
          (candidate) => candidate.responseId === responseId &&
            this.state.sessions[`${principalId}:${candidate.sessionId}`]?.responseId === responseId
        );
      return response ? cloneValue(response) : undefined;
    });
  }

  async deleteResponse(principalId: string, responseId: string): Promise<DeleteResponseResult> {
    return this.withLock(async () => {
      this.assertInitialized();
      const pruned = pruneState(this.state);
      const result = deleteResponseInState(this.state, principalId, responseId);
      if (result.kind === "deleted" || pruned.sessions || pruned.responses) {
        await this.persist();
      }
      return result;
    });
  }

  async prune(now = new Date()): Promise<{ sessions: number; responses: number }> {
    return this.withLock(async () => {
      this.assertInitialized();
      const result = pruneState(this.state, now);
      if (result.sessions || result.responses) await this.persist();
      return result;
    });
  }

  async health(): Promise<StoreHealth> {
    if (!this.initialized) {
      return { healthy: false, detail: "file store not initialized" };
    }
    try {
      await stat(this.filePath);
      return { healthy: true, detail: `file store ready at ${this.filePath}` };
    } catch (error) {
      return {
        healthy: false,
        detail: `file store unavailable: ${error instanceof Error ? error.message : String(error)}`
      };
    }
  }

  async close(): Promise<void> {
    await this.queue;
    this.initialized = false;
  }

  private async persist(): Promise<void> {
    const temporary = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify(this.state, null, 2)}\n`, {
        encoding: "utf8",
        mode: 0o600
      });
      await rename(temporary, this.filePath);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private assertInitialized(): void {
    if (!this.initialized) throw new Error("FileFormStore is not initialized.");
  }

  private withLock<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation);
    this.queue = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }
}
