/**
 * Event ledger for operation lifecycle events.
 *
 * Append-only event log. In-memory for OSS; production would use a durable store.
 */

import { randomUUID } from "node:crypto";
import type { EventType, MemoryScope, OperationEvent } from "../types.js";

export class EventLedger {
  private readonly events: OperationEvent[] = [];
  private readonly schemaVersion: string;

  constructor(schemaVersion = "1.0.0") {
    this.schemaVersion = schemaVersion;
  }

  /**
   * Emit a lifecycle event.
   */
  emit(
    operationId: string,
    eventType: EventType,
    scope?: MemoryScope,
    payload?: Record<string, unknown>,
  ): OperationEvent {
    const event: OperationEvent = {
      eventId: `evt-${randomUUID().replace(/-/g, "").slice(0, 16)}`,
      schemaVersion: this.schemaVersion,
      operationId,
      eventType,
      timestamp: new Date(),
      tenantId: scope?.tenantId,
      projectId: scope?.projectId,
      payload,
    };
    this.events.push(event);
    return event;
  }

  /**
   * Query events with filtering and cursor-based pagination.
   */
  query(options: {
    operationId?: string;
    tenantId?: string;
    projectId?: string;
    eventType?: EventType;
    from?: Date;
    to?: Date;
    limit?: number;
    cursor?: string;
  }): { events: OperationEvent[]; nextCursor?: string } {
    const {
      operationId,
      tenantId,
      projectId,
      eventType,
      from,
      to,
      limit = 100,
      cursor,
    } = options;

    let filtered = [...this.events];

    if (operationId) {
      filtered = filtered.filter((e) => e.operationId === operationId);
    }
    if (tenantId) {
      filtered = filtered.filter((e) => e.tenantId === tenantId);
    }
    if (projectId) {
      filtered = filtered.filter((e) => e.projectId === projectId);
    }
    if (eventType) {
      filtered = filtered.filter((e) => e.eventType === eventType);
    }
    if (from) {
      filtered = filtered.filter((e) => e.timestamp >= from);
    }
    if (to) {
      filtered = filtered.filter((e) => e.timestamp <= to);
    }

    // Cursor-based pagination (cursor = event_id to start after)
    if (cursor) {
      const idx = filtered.findIndex((e) => e.eventId === cursor);
      if (idx >= 0) {
        filtered = filtered.slice(idx + 1);
      }
    }

    const hasMore = filtered.length > limit;
    const page = filtered.slice(0, limit);
    const nextCursor = hasMore && page.length > 0 ? page[page.length - 1].eventId : undefined;

    return { events: page, nextCursor };
  }

  /**
   * Get all events for a specific operation.
   */
  getEventsForOperation(operationId: string): OperationEvent[] {
    return this.events.filter((e) => e.operationId === operationId);
  }

  /**
   * Clear all events (useful for testing).
   */
  clear(): void {
    this.events.length = 0;
  }
}
