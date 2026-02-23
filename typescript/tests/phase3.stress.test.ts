/**
 * Phase 3 stress tests for event pipeline and adapter throughput.
 */

import { performance } from "node:perf_hooks";
import { jest } from "@jest/globals";
import {
  AsyncEventPipeline,
  EventLedger,
  EventType,
  InMemoryAdapter,
} from "../src/index.js";
import type { MemoryRecord } from "../src/index.js";

function makeMemory(id: string, content: string): MemoryRecord {
  return {
    memoryId: id,
    content,
    tags: ["bench"],
    scope: {
      tenantId: "tenant-stress",
      projectId: "project-stress",
      agentId: "agent-stress",
    },
    metadata: {},
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe("Phase 3 Stress", () => {
  jest.setTimeout(30000);

  test("async event pipeline drains high-volume queue without loss", () => {
    const total = 2000;
    const ledger = new EventLedger("1.0.0");
    const pipeline = new AsyncEventPipeline(ledger, {
      maxBatchSize: total,
      maxQueueSize: total,
      flushInterval: 10,
    });

    for (let i = 0; i < total; i++) {
      pipeline.emitAsync(`op-stress-${i}`, EventType.RECEIVED, {
        tenantId: "tenant-stress",
        projectId: "project-stress",
        agentId: "agent-stress",
      });
    }
    pipeline.stop();

    const { events } = ledger.query({ limit: total + 10 });
    expect(events).toHaveLength(total);
  });

  test("in-memory adapter handles bulk CRUD load", async () => {
    const adapter = new InMemoryAdapter();
    const total = 750;
    const start = performance.now();

    for (let i = 0; i < total; i++) {
      await adapter.createMemory(makeMemory(`stress-${i}`, `stress content ${i}`));
    }

    for (let i = 0; i < total; i++) {
      await adapter.updateMemory(`stress-${i}`, {
        content: `updated stress content ${i}`,
      });
    }

    const hits = await adapter.searchMemories(
      "updated stress content",
      {
        tenant_id: "tenant-stress",
        project_id: "project-stress",
        agent_id: "agent-stress",
      },
      total,
    );
    expect(hits.length).toBe(total);

    for (let i = 0; i < total; i++) {
      await adapter.deleteMemory(`stress-${i}`);
    }

    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(20_000);
  });
});
