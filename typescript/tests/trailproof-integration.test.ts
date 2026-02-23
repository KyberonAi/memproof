/**
 * Trailproof integration tests for Memproof TypeScript SDK.
 */

import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Memproof } from "../src/index.js";
import { Trailproof } from "@kyberonai/trailproof";
import type { MemoryScope, OperationContext } from "../src/index.js";
import { ActorType } from "../src/index.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const POLICY_PATH = resolve(__dirname, "../../examples/memproof.yaml");

function scope(): MemoryScope {
  return { tenantId: "tenant-1", projectId: "project-1", agentId: "agent-1" };
}

function ctx(): OperationContext {
  return {
    actorType: ActorType.AGENT,
    actorId: "agent-1",
    source: "langgraph",
    timestamp: new Date(),
  };
}

describe("Trailproof Integration", () => {
  test("events are recorded with hash chain", async () => {
    const mp = new Memproof({ policy: POLICY_PATH });
    const result = await mp.remember("Test content", scope(), ctx());

    const trail = mp.queryAuditTrail({ traceId: result.operationId });
    expect(trail.events.length).toBeGreaterThanOrEqual(4);

    // Check hash chain
    for (const event of trail.events) {
      expect(event.hash).toBeDefined();
      expect(event.prev_hash).toBeDefined();
    }
  });

  test("verify returns intact for unmodified trail", async () => {
    const mp = new Memproof({ policy: POLICY_PATH });
    await mp.remember("Test content", scope(), ctx());

    const verification = mp.verifyAuditTrail();
    expect(verification.intact).toBe(true);
    expect(verification.total).toBeGreaterThan(0);
    expect(verification.broken).toHaveLength(0);
  });

  test("actor_id is recorded on events", async () => {
    const mp = new Memproof({ policy: POLICY_PATH });
    const result = await mp.remember("Test content", scope(), ctx());

    const trail = mp.queryAuditTrail({ traceId: result.operationId });
    for (const event of trail.events) {
      expect(event.actor_id).toBe("agent-1");
    }
  });

  test("trace_id links events to operation", async () => {
    const mp = new Memproof({ policy: POLICY_PATH });
    const r1 = await mp.remember("First", scope(), ctx());
    const r2 = await mp.remember("Second", scope(), ctx());

    const trail1 = mp.queryAuditTrail({ traceId: r1.operationId });
    const trail2 = mp.queryAuditTrail({ traceId: r2.operationId });

    // Each operation has its own trace
    expect(trail1.events.length).toBeGreaterThan(0);
    expect(trail2.events.length).toBeGreaterThan(0);

    // No cross-contamination
    for (const event of trail1.events) {
      expect(event.trace_id).toBe(r1.operationId);
    }
  });

  test("HMAC signing when key is configured", async () => {
    const mp = new Memproof({
      policy: POLICY_PATH,
      trailSigningKey: "test-signing-key-for-memproof",
    });
    const result = await mp.remember("Signed content", scope(), ctx());

    const trail = mp.queryAuditTrail({ traceId: result.operationId });
    for (const event of trail.events) {
      expect(event.signature).toBeDefined();
      expect(event.signature).not.toBeNull();
    }

    const verification = mp.verifyAuditTrail();
    expect(verification.intact).toBe(true);
  });

  test("namespaced event types", async () => {
    const mp = new Memproof({ policy: POLICY_PATH });
    const result = await mp.remember("Test content", scope(), ctx());

    const trail = mp.queryAuditTrail({ traceId: result.operationId });
    const eventTypes = trail.events.map((e: any) => e.event_type);

    expect(eventTypes).toContain("memproof.pipeline.received");
    expect(eventTypes).toContain("memproof.pipeline.committed");
  });

  test("standalone Trailproof instance works", () => {
    const tp = new Trailproof({ store: "memory" });

    tp.emit({
      eventType: "test.event",
      actorId: "test-actor",
      tenantId: "test-tenant",
      payload: { key: "value" },
    });

    const result = tp.query({});
    expect(result.events).toHaveLength(1);

    const verification = tp.verify();
    expect(verification.intact).toBe(true);
  });
});
