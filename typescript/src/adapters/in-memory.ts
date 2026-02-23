/**
 * In-memory adapter for testing and development.
 */

import type { MemoryRecord, MemorySearchHit } from "../types.js";
import { AdapterError, type MemoryAdapter } from "./base.js";

export class InMemoryAdapter implements MemoryAdapter {
  private readonly store = new Map<string, MemoryRecord>();

  get providerName(): string {
    return "in_memory";
  }

  async createMemory(memory: MemoryRecord): Promise<MemoryRecord> {
    if (this.store.has(memory.memoryId)) {
      throw new AdapterError(
        "CONFLICT",
        `Memory ${memory.memoryId} already exists`,
        this.providerName,
      );
    }
    this.store.set(memory.memoryId, memory);
    return memory;
  }

  async updateMemory(
    memoryId: string,
    patch: Record<string, unknown>,
  ): Promise<MemoryRecord> {
    const existing = this.store.get(memoryId);
    if (!existing) {
      throw new AdapterError(
        "NOT_FOUND",
        `Memory ${memoryId} not found`,
        this.providerName,
      );
    }

    const updated: MemoryRecord = { ...existing, updatedAt: new Date() };

    if (patch.content != null) {
      updated.content = patch.content as string;
    }
    if (patch.tags != null) {
      updated.tags = patch.tags as string[];
    }
    if (
      patch.metadataPatch != null ||
      patch.metadata_patch != null
    ) {
      const metaPatch =
        (patch.metadataPatch as Record<string, unknown>) ??
        (patch.metadata_patch as Record<string, unknown>);
      updated.metadata = { ...(updated.metadata ?? {}), ...metaPatch };
    }
    if (patch.ttlSeconds != null || patch.ttl_seconds != null) {
      updated.ttlSeconds =
        (patch.ttlSeconds as number) ?? (patch.ttl_seconds as number);
    }

    this.store.set(memoryId, updated);
    return updated;
  }

  async deleteMemory(memoryId: string): Promise<boolean> {
    if (!this.store.has(memoryId)) {
      throw new AdapterError(
        "NOT_FOUND",
        `Memory ${memoryId} not found`,
        this.providerName,
      );
    }
    this.store.delete(memoryId);
    return true;
  }

  async getMemory(memoryId: string): Promise<MemoryRecord | undefined> {
    return this.store.get(memoryId);
  }

  async searchMemories(
    query: string,
    scope: Record<string, unknown>,
    limit = 20,
    _filters?: Record<string, unknown>,
  ): Promise<MemorySearchHit[]> {
    const results: MemorySearchHit[] = [];
    const queryLower = query.toLowerCase();

    for (const mem of this.store.values()) {
      // Scope filter
      if (scope.tenant_id && mem.scope.tenantId !== scope.tenant_id) continue;
      if (scope.project_id && mem.scope.projectId !== scope.project_id) continue;
      if (scope.agent_id && mem.scope.agentId !== scope.agent_id) continue;
      // Also support camelCase scope keys
      if (scope.tenantId && mem.scope.tenantId !== scope.tenantId) continue;
      if (scope.projectId && mem.scope.projectId !== scope.projectId) continue;
      if (scope.agentId && mem.scope.agentId !== scope.agentId) continue;

      // Simple text matching
      let score: number;
      if (mem.content.toLowerCase().includes(queryLower)) {
        score = 0.9;
      } else if (mem.tags.some((t) => t.toLowerCase().includes(queryLower))) {
        score = 0.7;
      } else {
        continue;
      }

      results.push({ memory: mem, score });
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, limit);
  }

  /** Clear all stored memories (useful for testing). */
  clear(): void {
    this.store.clear();
  }
}
