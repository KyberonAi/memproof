/**
 * mem0 memory adapter for Memproof (TypeScript).
 *
 * Integrates with mem0 as a memory backend. Falls back to in-memory
 * if no mem0 client is provided. Implements the same contract as the
 * Python Mem0Adapter.
 *
 * Usage:
 *   import { Mem0Adapter } from "@kyberon/memproof";
 *
 *   const adapter = new Mem0Adapter({ apiKey: "m0-xxx" });
 */

import type { MemoryRecord, MemorySearchHit, MemoryScope } from "../types.js";
import { AdapterError, type MemoryAdapter } from "./base.js";

export interface Mem0AdapterOptions {
  /** mem0 API key for cloud client. */
  apiKey?: string;
  /** Organization ID for mem0 cloud. */
  orgId?: string;
  /** Project ID for mem0 cloud. */
  projectId?: string;
  /** Custom base URL for self-hosted mem0. */
  baseUrl?: string;
  /** Pre-built mem0 client instance (any object with add/get/update/delete/search methods). */
  client?: Mem0Client;
}

/** Minimal mem0 client interface. */
export interface Mem0Client {
  add(content: string, options?: Record<string, unknown>): Promise<any> | any;
  get(memoryId: string): Promise<any> | any;
  update(memoryId: string, data: Record<string, unknown>): Promise<any> | any;
  delete(memoryId: string): Promise<any> | any;
  search(query: string, options?: Record<string, unknown>): Promise<any> | any;
}

export class Mem0Adapter implements MemoryAdapter {
  private readonly client?: Mem0Client;
  private readonly store = new Map<string, MemoryRecord>();

  get providerName(): string {
    return "mem0";
  }

  constructor(options: Mem0AdapterOptions = {}) {
    this.client = options.client;
  }

  async createMemory(memory: MemoryRecord): Promise<MemoryRecord> {
    if (this.client) {
      try {
        const result = await this.client.add(memory.content, {
          user_id: memory.scope.tenantId,
          agent_id: memory.scope.agentId,
          metadata: {
            memproof_id: memory.memoryId,
            tags: memory.tags,
            scope: {
              tenant_id: memory.scope.tenantId,
              project_id: memory.scope.projectId,
              agent_id: memory.scope.agentId,
              session_id: memory.scope.sessionId,
              subject_id: memory.scope.subjectId,
            },
            ...(memory.metadata ?? {}),
          },
        });

        if (result?.results?.[0]?.id) {
          return {
            ...memory,
            memoryId: result.results[0].id,
            metadata: {
              ...(memory.metadata ?? {}),
              mem0_id: result.results[0].id,
              memproof_original_id: memory.memoryId,
            },
          };
        }
        return memory;
      } catch (e) {
        throw new AdapterError(
          this.mapError(e),
          String(e),
          this.providerName,
        );
      }
    }

    // In-memory fallback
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
    if (this.client) {
      try {
        if (patch.content) {
          await this.client.update(memoryId, { data: patch.content as string });
        }
        const mem0Mem = await this.client.get(memoryId);
        if (!mem0Mem) {
          throw new AdapterError(
            "NOT_FOUND",
            `Memory ${memoryId} not found`,
            this.providerName,
          );
        }
        const metadata = mem0Mem.metadata ?? {};
        const scopeData = metadata.scope ?? {};
        delete metadata.scope;
        const tags = metadata.tags ?? [];
        delete metadata.tags;

        return {
          memoryId,
          content: mem0Mem.memory ?? (patch.content as string) ?? "",
          tags,
          scope: {
            tenantId: scopeData.tenant_id ?? "",
            projectId: scopeData.project_id ?? "",
            agentId: scopeData.agent_id ?? "",
            sessionId: scopeData.session_id,
            subjectId: scopeData.subject_id,
          },
          metadata,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
      } catch (e) {
        if (e instanceof AdapterError) throw e;
        throw new AdapterError(
          this.mapError(e),
          String(e),
          this.providerName,
        );
      }
    }

    // In-memory fallback
    const existing = this.store.get(memoryId);
    if (!existing) {
      throw new AdapterError(
        "NOT_FOUND",
        `Memory ${memoryId} not found`,
        this.providerName,
      );
    }
    const updated: MemoryRecord = { ...existing, updatedAt: new Date() };
    if (patch.content != null) updated.content = patch.content as string;
    if (patch.tags != null) updated.tags = patch.tags as string[];
    this.store.set(memoryId, updated);
    return updated;
  }

  async deleteMemory(memoryId: string): Promise<boolean> {
    if (this.client) {
      try {
        await this.client.delete(memoryId);
        return true;
      } catch (e) {
        throw new AdapterError(
          this.mapError(e),
          String(e),
          this.providerName,
        );
      }
    }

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
    if (this.client) {
      try {
        const mem0Mem = await this.client.get(memoryId);
        if (!mem0Mem) return undefined;

        const metadata = mem0Mem.metadata ?? {};
        const scopeData = metadata.scope ?? {};
        delete metadata.scope;
        const tags = metadata.tags ?? [];
        delete metadata.tags;

        return {
          memoryId,
          content: mem0Mem.memory ?? "",
          tags,
          scope: {
            tenantId: scopeData.tenant_id ?? "",
            projectId: scopeData.project_id ?? "",
            agentId: scopeData.agent_id ?? "",
            sessionId: scopeData.session_id,
            subjectId: scopeData.subject_id,
          },
          metadata,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
      } catch (e) {
        throw new AdapterError(
          this.mapError(e),
          String(e),
          this.providerName,
        );
      }
    }

    return this.store.get(memoryId);
  }

  async searchMemories(
    query: string,
    scope: Record<string, unknown>,
    limit = 20,
    _filters?: Record<string, unknown>,
  ): Promise<MemorySearchHit[]> {
    if (this.client) {
      try {
        const results = await this.client.search(query, {
          user_id: scope.tenant_id ?? scope.tenantId,
          agent_id: scope.agent_id ?? scope.agentId,
          limit,
        });

        const resultList = results?.results ?? results ?? [];
        const hits: MemorySearchHit[] = [];

        for (const item of resultList) {
          const metadata = item.metadata ?? {};
          const scopeData = metadata.scope ?? {};
          delete metadata.scope;
          const tags = metadata.tags ?? [];
          delete metadata.tags;

          hits.push({
            memory: {
              memoryId: item.id ?? "",
              content: item.memory ?? "",
              tags,
              scope: {
                tenantId: scopeData.tenant_id ?? (scope.tenant_id as string) ?? "",
                projectId: scopeData.project_id ?? (scope.project_id as string) ?? "",
                agentId: scopeData.agent_id ?? (scope.agent_id as string) ?? "",
              },
              metadata,
              createdAt: new Date(),
              updatedAt: new Date(),
            },
            score: item.score ?? 0.5,
          });
        }
        return hits.slice(0, limit);
      } catch (e) {
        throw new AdapterError(
          this.mapError(e),
          String(e),
          this.providerName,
        );
      }
    }

    // In-memory fallback
    const results: MemorySearchHit[] = [];
    const queryLower = query.toLowerCase();

    for (const mem of this.store.values()) {
      if (scope.tenant_id && mem.scope.tenantId !== scope.tenant_id) continue;
      if (scope.tenantId && mem.scope.tenantId !== scope.tenantId) continue;

      if (mem.content.toLowerCase().includes(queryLower)) {
        results.push({ memory: mem, score: 0.8 });
      }
    }
    return results.slice(0, limit);
  }

  clear(): void {
    this.store.clear();
  }

  private mapError(e: unknown): string {
    const errStr = String(e).toLowerCase();
    if (errStr.includes("not found") || errStr.includes("404")) return "NOT_FOUND";
    if (errStr.includes("conflict") || errStr.includes("already exists")) return "CONFLICT";
    if (errStr.includes("validation") || errStr.includes("invalid")) return "VALIDATION_ERROR";
    if (errStr.includes("permission") || errStr.includes("forbidden") || errStr.includes("403")) return "PERMISSION_DENIED";
    if (errStr.includes("unauthorized") || errStr.includes("401")) return "PERMISSION_DENIED";
    return "PROVIDER_UNAVAILABLE";
  }
}
