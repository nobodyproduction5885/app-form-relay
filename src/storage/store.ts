import type {
  CommitResponseResult,
  CreateSessionResult,
  DeleteResponseResult,
  FormResponse,
  FormSession
} from "../domain/types.ts";

export interface StoreHealth {
  healthy: boolean;
  detail: string;
}

export interface FormStore {
  initialize(): Promise<void>;
  createSession(principalId: string, session: FormSession): Promise<CreateSessionResult>;
  getSession(principalId: string, sessionId: string): Promise<FormSession | undefined>;
  commitResponse(principalId: string, response: FormResponse): Promise<CommitResponseResult>;
  getResponse(principalId: string, responseId: string): Promise<FormResponse | undefined>;
  deleteResponse(principalId: string, responseId: string): Promise<DeleteResponseResult>;
  prune(now?: Date): Promise<{ sessions: number; responses: number }>;
  health(): Promise<StoreHealth>;
  close(): Promise<void>;
}

export interface StoreState {
  formatVersion: 1;
  sessions: Record<string, FormSession>;
  responses: Record<string, FormResponse>;
  requestIndex: Record<string, string>;
  completionIndex: Record<string, string>;
}

export function emptyStoreState(): StoreState {
  return {
    formatVersion: 1,
    sessions: {},
    responses: {},
    requestIndex: {},
    completionIndex: {}
  };
}

export function cloneValue<T>(value: T): T {
  return structuredClone(value);
}

export function scopedKey(principalId: string, id: string): string {
  return `${principalId}:${id}`;
}

export function completionIndexKey(
  principalId: string,
  sessionId: string,
  idempotencyKey: string
): string {
  return `${principalId}:${sessionId}:${idempotencyKey}`;
}

function removeSessionIndexes(
  state: StoreState,
  sessionKey: string
): void {
  for (const [requestKey, indexedSessionId] of Object.entries(state.requestIndex)) {
    if (indexedSessionId === sessionKey) delete state.requestIndex[requestKey];
  }

  const completionPrefix = `${sessionKey}:`;
  for (const key of Object.keys(state.completionIndex)) {
    if (key.startsWith(completionPrefix)) delete state.completionIndex[key];
  }
}

function deleteSessionRecord(
  state: StoreState,
  sessionKey: string
): void {
  delete state.sessions[sessionKey];
  removeSessionIndexes(state, sessionKey);
}

export function createSessionInState(
  state: StoreState,
  principalId: string,
  session: FormSession
): CreateSessionResult {
  const sessionKey = scopedKey(principalId, session.sessionId);
  const requestKey = session.requestId ? scopedKey(principalId, session.requestId) : undefined;
  if (requestKey) {
    const existingId = state.requestIndex[requestKey];
    if (existingId) {
      const existing = state.sessions[existingId];
      if (existing && existing.specDigest === session.specDigest) {
        return { kind: "existing", session: cloneValue(existing) };
      }
      return {
        kind: "conflict",
        message: "requestId was already used for a different form specification."
      };
    }
  }
  state.sessions[sessionKey] = cloneValue(session);
  if (requestKey) state.requestIndex[requestKey] = sessionKey;
  return { kind: "created", session: cloneValue(session) };
}

export function commitResponseInState(
  state: StoreState,
  principalId: string,
  response: FormResponse
): CommitResponseResult {
  const sessionKey = scopedKey(principalId, response.sessionId);
  const idempotencyIndex = completionIndexKey(
    principalId,
    response.sessionId,
    response.idempotencyKey
  );
  const indexedResponseId = state.completionIndex[idempotencyIndex];
  if (indexedResponseId) {
    const indexedResponse = state.responses[indexedResponseId];
    return indexedResponse
      ? { kind: "existing", response: cloneValue(indexedResponse) }
      : {
          kind: "conflict",
          message: "Idempotency index points to a missing response."
        };
  }

  const session = state.sessions[sessionKey];
  if (!session) return { kind: "missing_session", message: "Form session was not found." };

  if (session.responseId) {
    const existing = state.responses[scopedKey(principalId, session.responseId)];
    if (
      existing &&
      existing.answerDigest === response.answerDigest &&
      existing.status === response.status
    ) {
      state.completionIndex[idempotencyIndex] = scopedKey(principalId, existing.responseId);
      return { kind: "existing", response: cloneValue(existing) };
    }
    return {
      kind: "conflict",
      message: "This form session was already completed with different data."
    };
  }

  const responseKey = scopedKey(principalId, response.responseId);
  state.responses[responseKey] = cloneValue(response);
  state.completionIndex[idempotencyIndex] = responseKey;
  state.sessions[sessionKey] = {
    ...session,
    responseId: response.responseId
  };
  return { kind: "created", response: cloneValue(response) };
}

/**
 * Delete a principal-owned canonical response and all server-side references
 * that could recreate, retrieve, or replay it. Missing and cross-principal IDs
 * deliberately share the same result to avoid existence disclosure.
 */
export function deleteResponseInState(
  state: StoreState,
  principalId: string,
  responseId: string
): DeleteResponseResult {
  const responseKey = scopedKey(principalId, responseId);
  const response = state.responses[responseKey];
  let sessionEntry: [string, FormSession] | undefined;

  if (response) {
    const sessionKey = scopedKey(principalId, response.sessionId);
    const session = state.sessions[sessionKey];
    if (session) sessionEntry = [sessionKey, session];
    delete state.responses[responseKey];
  } else {
    sessionEntry = Object.entries(state.sessions).find(
      ([key, session]) => key.startsWith(`${principalId}:`) && session.responseId === responseId
    );
  }

  if (sessionEntry) {
    deleteSessionRecord(state, sessionEntry[0]);
  }

  for (const [key, indexedResponseId] of Object.entries(state.completionIndex)) {
    if (indexedResponseId === responseKey) delete state.completionIndex[key];
  }

  return {
    kind: response || sessionEntry ? "deleted" : "missing",
    responseId
  };
}

export function pruneState(
  state: StoreState,
  now = new Date()
): { sessions: number; responses: number } {
  const timestamp = now.getTime();
  let sessions = 0;
  let responses = 0;

  for (const [sessionKey, session] of Object.entries(state.sessions)) {
    if (Date.parse(session.expiresAt) <= timestamp) {
      deleteSessionRecord(state, sessionKey);
      sessions += 1;
    }
  }

  for (const [responseKey, response] of Object.entries(state.responses)) {
    if (Date.parse(response.expiresAt) <= timestamp) {
      const principalId = responseKey.slice(0, -(response.responseId.length + 1));
      const sessionKey = scopedKey(principalId, response.sessionId);
      const session = state.sessions[sessionKey];
      if (session) {
        deleteSessionRecord(state, sessionKey);
        sessions += 1;
      }
      delete state.responses[responseKey];
      responses += 1;
      for (const [key, indexedResponseId] of Object.entries(state.completionIndex)) {
        if (indexedResponseId === responseKey) delete state.completionIndex[key];
      }
    }
  }

  return { sessions, responses };
}
