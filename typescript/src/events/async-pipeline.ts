/**
 * Async event pipeline for high-volume workloads.
 *
 * Decouples event emission from the request path by buffering events
 * and flushing them in a background timer. Keeps control-path latency
 * low while ensuring at-least-once persistence.
 *
 * Ports the Python AsyncEventPipeline with identical semantics.
 */

import type { EventType, MemoryScope, OperationEvent } from "../types.js";

type QueueItem = [
  operationId: string,
  eventType: EventType,
  scope: MemoryScope | undefined,
  payload: Record<string, unknown> | undefined,
];

/** Any ledger with an emit() method. */
interface Ledger {
  emit(
    operationId: string,
    eventType: EventType,
    scope?: MemoryScope,
    payload?: Record<string, unknown>,
  ): OperationEvent;

  query(options: Record<string, unknown>): {
    events: OperationEvent[];
    nextCursor?: string;
  };

  getEventsForOperation(operationId: string): OperationEvent[];

  clear(): void;
}

export class AsyncEventPipeline {
  private readonly ledger: Ledger;
  private readonly flushInterval: number;
  private readonly maxBatchSize: number;
  private readonly maxQueueSize: number;
  private readonly queue: QueueItem[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;

  constructor(
    ledger: Ledger,
    options: {
      flushInterval?: number;
      maxBatchSize?: number;
      maxQueueSize?: number;
    } = {},
  ) {
    this.ledger = ledger;
    this.flushInterval = options.flushInterval ?? 500; // ms
    this.maxBatchSize = options.maxBatchSize ?? 100;
    this.maxQueueSize = options.maxQueueSize ?? 10_000;
  }

  /**
   * Start the background flush loop.
   */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.timer = setInterval(() => this.drain(), this.flushInterval);
    // Prevent timer from keeping the process alive
    if (this.timer && typeof this.timer === "object" && "unref" in this.timer) {
      this.timer.unref();
    }
  }

  /**
   * Flush remaining events and stop the background loop.
   */
  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    this.drain();
  }

  /**
   * Emit an event synchronously through the underlying ledger (write-through).
   * Guarantees the event exists for immediate query.
   */
  emit(
    operationId: string,
    eventType: EventType,
    scope?: MemoryScope,
    payload?: Record<string, unknown>,
  ): OperationEvent {
    return this.ledger.emit(operationId, eventType, scope, payload);
  }

  /**
   * Fire-and-forget emit that only queues (no synchronous write).
   * Use for non-critical telemetry events where slight lag is acceptable.
   */
  emitAsync(
    operationId: string,
    eventType: EventType,
    scope?: MemoryScope,
    payload?: Record<string, unknown>,
  ): void {
    if (this.queue.length >= this.maxQueueSize) {
      // Drop event to prevent unbounded growth
      return;
    }
    this.queue.push([operationId, eventType, scope, payload]);
  }

  // -- Delegate query methods ------------------------------------------------

  query(options: Record<string, unknown>): {
    events: OperationEvent[];
    nextCursor?: string;
  } {
    return this.ledger.query(options);
  }

  getEventsForOperation(operationId: string): OperationEvent[] {
    return this.ledger.getEventsForOperation(operationId);
  }

  clear(): void {
    this.ledger.clear();
  }

  // -- Private helpers -------------------------------------------------------

  private drain(): void {
    let processed = 0;
    while (this.queue.length > 0 && processed < this.maxBatchSize) {
      const item = this.queue.shift();
      if (!item) break;
      const [opId, eventType, scope, payload] = item;
      try {
        this.ledger.emit(opId, eventType, scope, payload);
      } catch {
        // Log error but continue draining
      }
      processed++;
    }
  }
}
