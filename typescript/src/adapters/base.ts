/**
 * Base adapter interface for memory providers.
 *
 * All adapters must implement this interface and map provider errors
 * to canonical AdapterError codes.
 */

import type { MemoryRecord, MemorySearchHit } from "../types.js";

/**
 * Canonical adapter error with error code and provider name.
 */
export class AdapterError extends Error {
  readonly code: string;
  readonly provider: string;

  constructor(code: string, message: string, provider = "") {
    super(message);
    this.name = "AdapterError";
    this.code = code;
    this.provider = provider;
  }
}

/**
 * Adapter contract per ARCHITECTURE.md section 6.
 *
 * Each adapter must support CRUD + search and map provider errors
 * to canonical codes: NOT_FOUND, CONFLICT, VALIDATION_ERROR,
 * PROVIDER_UNAVAILABLE, PERMISSION_DENIED.
 */
export interface MemoryAdapter {
  /** Provider name (e.g. "in_memory", "langgraph"). */
  readonly providerName: string;

  /** Persist a new memory record. */
  createMemory(memory: MemoryRecord): Promise<MemoryRecord>;

  /** Apply a partial update to a memory record. */
  updateMemory(
    memoryId: string,
    patch: Record<string, unknown>,
  ): Promise<MemoryRecord>;

  /** Delete a memory record. */
  deleteMemory(memoryId: string): Promise<boolean>;

  /** Retrieve a memory record by ID. */
  getMemory(memoryId: string): Promise<MemoryRecord | undefined>;

  /** Search memories. Return ranked hits. */
  searchMemories(
    query: string,
    scope: Record<string, unknown>,
    limit?: number,
    filters?: Record<string, unknown>,
  ): Promise<MemorySearchHit[]>;
}
