/**
 * SQLite-backed durable event ledger for Memproof.
 *
 * Provides at-least-once persistence for operation lifecycle events
 * using an append-only SQLite database. Suitable for single-node
 * deployments and local development.
 *
 * Requires: npm install better-sqlite3
 *
 * Ports the Python SqliteEventLedger with identical schema and behaviour.
 */

import { randomUUID } from "node:crypto";
import type { EventType, MemoryScope, OperationEvent } from "../types.js";
import type { EventSigner } from "./signer.js";

// ---------------------------------------------------------------------------
// SQL definitions
// ---------------------------------------------------------------------------

const CREATE_TABLE = `
CREATE TABLE IF NOT EXISTS events (
    event_id       TEXT PRIMARY KEY,
    schema_version TEXT NOT NULL,
    operation_id   TEXT NOT NULL,
    event_type     TEXT NOT NULL,
    timestamp      TEXT NOT NULL,
    tenant_id      TEXT,
    project_id     TEXT,
    payload        TEXT,
    signature      TEXT
);
`;

const CREATE_INDEXES = `
CREATE INDEX IF NOT EXISTS idx_events_operation ON events(operation_id);
CREATE INDEX IF NOT EXISTS idx_events_tenant    ON events(tenant_id);
CREATE INDEX IF NOT EXISTS idx_events_type      ON events(event_type);
CREATE INDEX IF NOT EXISTS idx_events_ts        ON events(timestamp);
`;

// ---------------------------------------------------------------------------
// SqliteEventLedger
// ---------------------------------------------------------------------------

export class SqliteEventLedger {
  private readonly schemaVersion: string;
  private readonly signer?: EventSigner;
  private readonly db: any; // better-sqlite3 Database

  constructor(options: {
    schemaVersion?: string;
    dbPath?: string;
    signer?: EventSigner;
  } = {}) {
    this.schemaVersion = options.schemaVersion ?? "1.0.0";
    this.signer = options.signer;

    // Lazily import better-sqlite3
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    let Database: any;
    try {
      Database = require("better-sqlite3");
    } catch {
      throw new Error(
        "better-sqlite3 is required for SqliteEventLedger. Install it with: npm install better-sqlite3",
      );
    }

    const dbPath = options.dbPath ?? "memproof_events.db";
    this.db = new Database(dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.exec(CREATE_TABLE);
    this.db.exec(CREATE_INDEXES);
  }

  /**
   * Emit a lifecycle event and persist it to SQLite.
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

    let sig: string | null = null;
    if (this.signer) {
      sig = this.signer.sign(this.eventToJson(event));
    }

    this.db.prepare(`
      INSERT INTO events
      (event_id, schema_version, operation_id, event_type,
       timestamp, tenant_id, project_id, payload, signature)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      event.eventId,
      event.schemaVersion,
      event.operationId,
      event.eventType,
      event.timestamp.toISOString(),
      event.tenantId ?? null,
      event.projectId ?? null,
      payload ? JSON.stringify(payload) : null,
      sig,
    );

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

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (operationId) {
      clauses.push("operation_id = ?");
      params.push(operationId);
    }
    if (tenantId) {
      clauses.push("tenant_id = ?");
      params.push(tenantId);
    }
    if (projectId) {
      clauses.push("project_id = ?");
      params.push(projectId);
    }
    if (eventType) {
      clauses.push("event_type = ?");
      params.push(eventType);
    }
    if (from) {
      clauses.push("timestamp >= ?");
      params.push(from.toISOString());
    }
    if (to) {
      clauses.push("timestamp <= ?");
      params.push(to.toISOString());
    }
    if (cursor) {
      clauses.push("rowid > (SELECT rowid FROM events WHERE event_id = ?)");
      params.push(cursor);
    }

    const where = clauses.length > 0 ? clauses.join(" AND ") : "1=1";
    params.push(limit + 1);

    const sql = `SELECT * FROM events WHERE ${where} ORDER BY rowid ASC LIMIT ?`;
    const rows = this.db.prepare(sql).all(...params);

    const hasMore = rows.length > limit;
    const sliced = rows.slice(0, limit);

    const events = sliced.map((r: any) => this.rowToEvent(r));
    const nextCursor = hasMore && events.length > 0
      ? events[events.length - 1].eventId
      : undefined;

    return { events, nextCursor };
  }

  /**
   * Get all events for a specific operation.
   */
  getEventsForOperation(operationId: string): OperationEvent[] {
    const rows = this.db.prepare(
      "SELECT * FROM events WHERE operation_id = ? ORDER BY timestamp ASC",
    ).all(operationId);
    return rows.map((r: any) => this.rowToEvent(r));
  }

  /**
   * Get the stored signature for an event.
   */
  getSignature(eventId: string): string | undefined {
    const row = this.db.prepare(
      "SELECT signature FROM events WHERE event_id = ?",
    ).get(eventId);
    return row?.signature ?? undefined;
  }

  /**
   * Clear all events.
   */
  clear(): void {
    this.db.prepare("DELETE FROM events").run();
  }

  /**
   * Close the database connection.
   */
  close(): void {
    this.db.close();
  }

  // -- Private helpers -------------------------------------------------------

  private rowToEvent(row: any): OperationEvent {
    return {
      eventId: row.event_id,
      schemaVersion: row.schema_version,
      operationId: row.operation_id,
      eventType: row.event_type as EventType,
      timestamp: new Date(row.timestamp),
      tenantId: row.tenant_id ?? undefined,
      projectId: row.project_id ?? undefined,
      payload: row.payload ? JSON.parse(row.payload) : undefined,
    };
  }

  private eventToJson(event: OperationEvent): Record<string, unknown> {
    return {
      eventId: event.eventId,
      schemaVersion: event.schemaVersion,
      operationId: event.operationId,
      eventType: event.eventType,
      timestamp: event.timestamp.toISOString(),
      tenantId: event.tenantId,
      projectId: event.projectId,
      payload: event.payload,
    };
  }
}
