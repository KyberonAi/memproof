/**
 * LangGraph memory adapter for Memproof (TypeScript).
 *
 * Dual-mode adapter: uses a real HTTP backend when configured,
 * otherwise falls back to in-memory. Ports the Python LangGraphAdapter.
 */

import type { MemoryRecord, MemorySearchHit, MemoryScope } from "../types.js";
import { AdapterError, type MemoryAdapter } from "./base.js";

/** Backend interface for LangGraph HTTP communication. */
export interface LangGraphBackend {
  create(memory: MemoryRecord): Promise<MemoryRecord>;
  update(memoryId: string, patch: Record<string, unknown>): Promise<MemoryRecord>;
  delete(memoryId: string): Promise<boolean>;
  get(memoryId: string): Promise<MemoryRecord | undefined>;
  search(
    query: string,
    scope: Record<string, unknown>,
    limit?: number,
    filters?: Record<string, unknown>,
  ): Promise<MemorySearchHit[]>;
}

export class LangGraphAdapter implements MemoryAdapter {
  private readonly backend?: LangGraphBackend;
  private readonly store = new Map<string, MemoryRecord>();

  get providerName(): string {
    return "langgraph";
  }

  constructor(options: { backend?: LangGraphBackend } = {}) {
    this.backend = options.backend;
  }

  async createMemory(memory: MemoryRecord): Promise<MemoryRecord> {
    if (this.backend) {
      try { return await this.backend.create(memory); }
      catch (e) { throw new AdapterError(this.mapError(e), String(e), this.providerName); }
    }
    if (this.store.has(memory.memoryId)) {
      throw new AdapterError("CONFLICT", `Memory ${memory.memoryId} exists`, this.providerName);
    }
    this.store.set(memory.memoryId, memory);
    return memory;
  }

  async updateMemory(memoryId: string, patch: Record<string, unknown>): Promise<MemoryRecord> {
    if (this.backend) {
      try { return await this.backend.update(memoryId, patch); }
      catch (e) { throw new AdapterError(this.mapError(e), String(e), this.providerName); }
    }
    const existing = this.store.get(memoryId);
    if (!existing) throw new AdapterError("NOT_FOUND", `Memory ${memoryId} not found`, this.providerName);
    const updated: MemoryRecord = { ...existing, updatedAt: new Date() };
    if (patch.content != null) updated.content = patch.content as string;
    if (patch.tags != null) updated.tags = patch.tags as string[];
    this.store.set(memoryId, updated);
    return updated;
  }

  async deleteMemory(memoryId: string): Promise<boolean> {
    if (this.backend) {
      try { return await this.backend.delete(memoryId); }
      catch (e) { throw new AdapterError(this.mapError(e), String(e), this.providerName); }
    }
    if (!this.store.has(memoryId)) throw new AdapterError("NOT_FOUND", `Memory ${memoryId} not found`, this.providerName);
    this.store.delete(memoryId);
    return true;
  }

  async getMemory(memoryId: string): Promise<MemoryRecord | undefined> {
    if (this.backend) {
      try { return await this.backend.get(memoryId); }
      catch (e) { throw new AdapterError(this.mapError(e), String(e), this.providerName); }
    }
    return this.store.get(memoryId);
  }

  async searchMemories(query: string, scope: Record<string, unknown>, limit = 20, filters?: Record<string, unknown>): Promise<MemorySearchHit[]> {
    if (this.backend) {
      try { return await this.backend.search(query, scope, limit, filters); }
      catch (e) { throw new AdapterError(this.mapError(e), String(e), this.providerName); }
    }
    const results: MemorySearchHit[] = [];
    for (const mem of this.store.values()) {
      if (scope.tenant_id && mem.scope.tenantId !== scope.tenant_id) continue;
      if (query.toLowerCase().includes(mem.content.toLowerCase()) || mem.content.toLowerCase().includes(query.toLowerCase())) {
        results.push({ memory: mem, score: 0.8 });
      }
    }
    return results.slice(0, limit);
  }

  private mapError(e: unknown): string {
    const s = String(e).toLowerCase();
    if (s.includes("not found")) return "NOT_FOUND";
    if (s.includes("conflict") || s.includes("already exists")) return "CONFLICT";
    if (s.includes("validation")) return "VALIDATION_ERROR";
    if (s.includes("permission") || s.includes("forbidden")) return "PERMISSION_DENIED";
    return "PROVIDER_UNAVAILABLE";
  }
}
