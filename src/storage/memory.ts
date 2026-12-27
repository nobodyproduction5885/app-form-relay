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

export class MemoryFormStore implements FormStore {
  private state: StoreState = emptyStoreState();
  private initialized = false;

  async initialize(): Promise<void> {
    this.initialized = true;
  }

  async createSession(principalId: string, session: FormSession): Promise<CreateSessionResult> {
    this.assertInitialized();
    pruneState(this.state);
    return createSessionInState(this.state, principalId, session);
  }

  async getSession(principalId: string, sessionId: string): Promise<FormSession | undefined> {
    this.assertInitialized();
    pruneState(this.state);
    const session = this.state.sessions[`${principalId}:${sessionId}`];
    return session ? cloneValue(session) : undefined;
  }

  async commitResponse(principalId: string, response: FormResponse): Promise<CommitResponseResult> {
    this.assertInitialized();
    pruneState(this.state);
    return commitResponseInState(this.state, principalId, response);
  }

  async getResponse(principalId: string, responseId: string): Promise<FormResponse | undefined> {
    this.assertInitialized();
    pruneState(this.state);
    const response = this.state.responses[`${principalId}:${responseId}`] ??
      Object.values(this.state.responses).find(
        (candidate) => candidate.responseId === responseId &&
          this.state.sessions[`${principalId}:${candidate.sessionId}`]?.responseId === responseId
      );
    return response ? cloneValue(response) : undefined;
  }

  async deleteResponse(principalId: string, responseId: string): Promise<DeleteResponseResult> {
    this.assertInitialized();
    pruneState(this.state);
    return deleteResponseInState(this.state, principalId, responseId);
  }

  async prune(now = new Date()): Promise<{ sessions: number; responses: number }> {
    this.assertInitialized();
    return pruneState(this.state, now);
  }

  async health(): Promise<StoreHealth> {
    return {
      healthy: this.initialized,
      detail: this.initialized ? "memory store initialized" : "memory store not initialized"
    };
  }

  async close(): Promise<void> {
    this.state = emptyStoreState();
    this.initialized = false;
  }

  private assertInitialized(): void {
    if (!this.initialized) throw new Error("MemoryFormStore is not initialized.");
  }
}
