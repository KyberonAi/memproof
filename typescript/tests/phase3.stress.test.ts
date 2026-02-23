/**
 * Phase 3 stress tests for Trailproof event pipeline and adapter throughput.
 */

import { performance } from "node:perf_hooks";
import { jest } from "@jest/globals";
import {
  InMemoryAdapter,
} from "../src/index.js";
import type { MemoryRecord } from "../src/index.js";
import { Trailproof } from "@kyberonai/trailproof";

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

  test("trailproof handles high-volume event emission", () => {
    const total = 2000;
    const tp = new Trailproof({ store: "memory" });

    for (let i = 0; i < total; i++) {
      tp.emit({
        eventType: "memproof.pipeline.received",
        actorId: "agent-stress",
        tenantId: "tenant-stress",
        payload: { operation_id: `op-stress-${i}` },
        traceId: `op-stress-${i}`,
      });
    }

    const result = tp.query({ limit: total + 10 });
    expect(result.events).toHaveLength(total);

    const verification = tp.verify();
    expect(verification.intact).toBe(true);
    expect(verification.total).toBe(total);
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
