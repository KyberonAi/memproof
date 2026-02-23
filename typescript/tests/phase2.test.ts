/**
 * Phase 2 tests for Memproof TypeScript SDK.
 *
 * Tests: EventSigner, AsyncEventPipeline, ContentRedactor,
 * Mem0Adapter, LangGraphAdapter, OpenAISessionsAdapter, MCPMemoryAdapter,
 * PolicyWatcher.
 */

import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ---- Imports --------------------------------------------------------------

import { EventSigner } from "../src/events/signer.js";
import { EventLedger } from "../src/events/ledger.js";
import { AsyncEventPipeline } from "../src/events/async-pipeline.js";
import { ContentRedactor } from "../src/redaction.js";
import { Mem0Adapter } from "../src/adapters/mem0.js";
import { LangGraphAdapter } from "../src/adapters/langgraph.js";
import { OpenAISessionsAdapter } from "../src/adapters/openai-sessions.js";
import { MCPMemoryAdapter } from "../src/adapters/mcp-memory.js";
import { PolicyEngine, PolicyConfig, loadPolicy } from "../src/policy/engine.js";
import { PolicyWatcher } from "../src/policy/hot-reload.js";
import { EventType } from "../src/types.js";
import type { MemoryRecord } from "../src/types.js";

// ---- Test helpers ---------------------------------------------------------

const POLICY_PATH = join(__dirname, "..", "..", "examples", "memproof.yaml");

function makeMemory(id: string, content = "test content"): MemoryRecord {
  return {
    memoryId: id,
    content,
    tags: ["test"],
    scope: { tenantId: "t1", projectId: "p1", agentId: "a1" },
    metadata: {},
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

// ===========================================================================
// EventSigner
// ===========================================================================

describe("EventSigner", () => {
  const signer = new EventSigner("test-secret-key-12345");

  test("sign produces hmac-sha256 prefixed signature", () => {
    const data = { eventId: "evt-1", operationId: "op-1", eventType: "received" };
    const sig = signer.sign(data);
    expect(sig).toMatch(/^hmac-sha256:[a-f0-9]{64}$/);
  });

  test("verify returns true for valid signature", () => {
    const data = { eventId: "evt-1", operationId: "op-1", eventType: "received" };
    const sig = signer.sign(data);
    expect(signer.verify(data, sig)).toBe(true);
  });

  test("verify returns false for tampered data", () => {
    const data = { eventId: "evt-1", operationId: "op-1", eventType: "received" };
    const sig = signer.sign(data);
    const tampered = { ...data, operationId: "op-HACKED" };
    expect(signer.verify(tampered, sig)).toBe(false);
  });

  test("verify returns false for nested tampering", () => {
    const data = {
      eventId: "evt-1",
      payload: {
        scope: { tenant: "t1", project: "p1" },
      },
    };
    const sig = signer.sign(data);
    const tampered = {
      eventId: "evt-1",
      payload: {
        scope: { tenant: "t1", project: "p2" },
      },
    };
    expect(signer.verify(tampered, sig)).toBe(false);
  });

  test("verify returns false for invalid format", () => {
    const data = { eventId: "evt-1" };
    expect(signer.verify(data, "invalid-no-colon")).toBe(false);
    expect(signer.verify(data, "wrong-algo:abcdef")).toBe(false);
  });

  test("different keys produce different signatures", () => {
    const signer2 = new EventSigner("different-key");
    const data = { foo: "bar" };
    expect(signer.sign(data)).not.toBe(signer2.sign(data));
  });

  test("constructor throws on empty key", () => {
    expect(() => new EventSigner("")).toThrow();
  });
});

// ===========================================================================
// AsyncEventPipeline
// ===========================================================================

describe("AsyncEventPipeline", () => {
  test("emit delegates to underlying ledger synchronously", () => {
    const ledger = new EventLedger("1.0.0");
    const pipeline = new AsyncEventPipeline(ledger);

    const event = pipeline.emit("op-1", EventType.RECEIVED, {
      tenantId: "t1",
      projectId: "p1",
      agentId: "a1",
    });

    expect(event.eventType).toBe("received");
    expect(pipeline.getEventsForOperation("op-1")).toHaveLength(1);
  });

  test("emitAsync queues events for background processing", () => {
    const ledger = new EventLedger("1.0.0");
    const pipeline = new AsyncEventPipeline(ledger, { flushInterval: 50 });

    pipeline.emitAsync("op-async", EventType.RECEIVED, {
      tenantId: "t1",
      projectId: "p1",
      agentId: "a1",
    });

    // Not yet flushed
    expect(ledger.getEventsForOperation("op-async")).toHaveLength(0);
  });

  test("start and stop lifecycle", () => {
    const ledger = new EventLedger("1.0.0");
    const pipeline = new AsyncEventPipeline(ledger, { flushInterval: 10 });

    pipeline.start();

    pipeline.emitAsync("op-bg", EventType.COMMITTED, {
      tenantId: "t1",
      projectId: "p1",
      agentId: "a1",
    });

    // Stop flushes remaining events
    pipeline.stop();
    expect(ledger.getEventsForOperation("op-bg")).toHaveLength(1);
  });

  test("drops events when queue is full", () => {
    const ledger = new EventLedger("1.0.0");
    const pipeline = new AsyncEventPipeline(ledger, { maxQueueSize: 2 });

    for (let i = 0; i < 5; i++) {
      pipeline.emitAsync(`op-${i}`, EventType.RECEIVED, {
        tenantId: "t1",
        projectId: "p1",
        agentId: "a1",
      });
    }

    pipeline.stop(); // Flush
    // Only 2 should have been queued (maxQueueSize=2)
    const allEvents = ledger.query({}).events;
    expect(allEvents.length).toBe(2);
  });
});

// ===========================================================================
// ContentRedactor
// ===========================================================================

describe("ContentRedactor", () => {
  test("redacts SSN patterns", () => {
    const redactor = new ContentRedactor();
    const [redacted, result] = redactor.redact("My SSN is 123-45-6789");
    expect(redacted).toContain("[SSN_REDACTED]");
    expect(redacted).not.toContain("123-45-6789");
    expect(result.wasRedacted).toBe(true);
    expect(result.redactions).toHaveLength(1);
    expect(result.redactions[0].pattern).toBe("SSN");
  });

  test("redacts email addresses", () => {
    const redactor = new ContentRedactor();
    const [redacted] = redactor.redact("Contact john@example.com for help");
    expect(redacted).toContain("[EMAIL_REDACTED]");
    expect(redacted).not.toContain("john@example.com");
  });

  test("redacts credit card numbers", () => {
    const redactor = new ContentRedactor();
    const [redacted] = redactor.redact("Card: 4111-1111-1111-1111");
    expect(redacted).toContain("[CARD_REDACTED]");
  });

  test("redacts API keys", () => {
    const redactor = new ContentRedactor();
    const [redacted] = redactor.redact("key: sk-abcdefghijklmnopqrstuvwxyz");
    expect(redacted).toContain("[APIKEY_REDACTED]");
  });

  test("redacts bearer tokens", () => {
    const redactor = new ContentRedactor();
    const [redacted] = redactor.redact("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.test");
    expect(redacted).toContain("[TOKEN_REDACTED]");
  });

  test("returns unchanged for clean content", () => {
    const redactor = new ContentRedactor();
    const [redacted, result] = redactor.redact("User prefers dark mode");
    expect(redacted).toBe("User prefers dark mode");
    expect(result.wasRedacted).toBe(false);
    expect(result.redactions).toHaveLength(0);
  });

  test("supports custom patterns", () => {
    const redactor = new ContentRedactor(
      [{ regex: "\\bfoo\\b", replacement: "[CUSTOM]", name: "CustomFoo" }],
      { useDefaults: false },
    );
    const [redacted, result] = redactor.redact("This is foo bar");
    expect(redacted).toBe("This is [CUSTOM] bar");
    expect(result.redactions[0].pattern).toBe("CustomFoo");
  });

  test("addPattern adds dynamic patterns", () => {
    const redactor = new ContentRedactor(undefined, { useDefaults: false });
    expect(redactor.patternCount).toBe(0);
    redactor.addPattern({ regex: "test", replacement: "[X]", name: "Test" });
    expect(redactor.patternCount).toBe(1);
  });

  test("multiple patterns applied in sequence", () => {
    const redactor = new ContentRedactor();
    const content = "SSN: 123-45-6789, email: alice@corp.io, key: sk-xyzxyzxyzxyzxyzxyzxyz123";
    const [redacted, result] = redactor.redact(content);
    expect(redacted).toContain("[SSN_REDACTED]");
    expect(redacted).toContain("[EMAIL_REDACTED]");
    expect(redacted).toContain("[APIKEY_REDACTED]");
    expect(result.redactions.length).toBeGreaterThanOrEqual(3);
  });
});

// ===========================================================================
// Mem0Adapter (in-memory fallback)
// ===========================================================================

describe("Mem0Adapter (in-memory)", () => {
  test("CRUD operations", async () => {
    const adapter = new Mem0Adapter();
    expect(adapter.providerName).toBe("mem0");

    // Create
    const mem = makeMemory("mem-m0-1", "hello from mem0");
    const created = await adapter.createMemory(mem);
    expect(created.memoryId).toBe("mem-m0-1");

    // Get
    const fetched = await adapter.getMemory("mem-m0-1");
    expect(fetched?.content).toBe("hello from mem0");

    // Update
    const updated = await adapter.updateMemory("mem-m0-1", { content: "updated content" });
    expect(updated.content).toBe("updated content");

    // Search
    const hits = await adapter.searchMemories("updated", { tenant_id: "t1" });
    expect(hits.length).toBeGreaterThanOrEqual(1);

    // Delete
    const deleted = await adapter.deleteMemory("mem-m0-1");
    expect(deleted).toBe(true);

    // Verify deleted
    const gone = await adapter.getMemory("mem-m0-1");
    expect(gone).toBeUndefined();
  });

  test("conflict on duplicate create", async () => {
    const adapter = new Mem0Adapter();
    await adapter.createMemory(makeMemory("mem-dup"));
    await expect(adapter.createMemory(makeMemory("mem-dup")))
      .rejects.toThrow();
  });

  test("not found on missing get", async () => {
    const adapter = new Mem0Adapter();
    const result = await adapter.getMemory("nonexistent");
    expect(result).toBeUndefined();
  });
});

// ===========================================================================
// LangGraphAdapter (in-memory fallback)
// ===========================================================================

describe("LangGraphAdapter (in-memory)", () => {
  test("CRUD operations", async () => {
    const adapter = new LangGraphAdapter();
    expect(adapter.providerName).toBe("langgraph");

    const mem = makeMemory("mem-lg-1", "langgraph memory");
    await adapter.createMemory(mem);

    const fetched = await adapter.getMemory("mem-lg-1");
    expect(fetched?.content).toBe("langgraph memory");

    await adapter.deleteMemory("mem-lg-1");
    const gone = await adapter.getMemory("mem-lg-1");
    expect(gone).toBeUndefined();
  });
});

// ===========================================================================
// OpenAISessionsAdapter (in-memory fallback)
// ===========================================================================

describe("OpenAISessionsAdapter (in-memory)", () => {
  test("CRUD operations", async () => {
    const adapter = new OpenAISessionsAdapter();
    expect(adapter.providerName).toBe("openai_sessions");

    const mem = makeMemory("mem-oai-1", "openai session memory");
    await adapter.createMemory(mem);

    const fetched = await adapter.getMemory("mem-oai-1");
    expect(fetched?.content).toBe("openai session memory");

    await adapter.deleteMemory("mem-oai-1");
    const gone = await adapter.getMemory("mem-oai-1");
    expect(gone).toBeUndefined();
  });
});

// ===========================================================================
// MCPMemoryAdapter (in-memory fallback)
// ===========================================================================

describe("MCPMemoryAdapter (in-memory)", () => {
  test("CRUD operations", async () => {
    const adapter = new MCPMemoryAdapter();
    expect(adapter.providerName).toBe("mcp");

    const mem = makeMemory("mem-mcp-1", "mcp memory");
    await adapter.createMemory(mem);

    const fetched = await adapter.getMemory("mem-mcp-1");
    expect(fetched?.content).toBe("mcp memory");

    await adapter.deleteMemory("mem-mcp-1");
    const gone = await adapter.getMemory("mem-mcp-1");
    expect(gone).toBeUndefined();
  });
});

// ===========================================================================
// PolicyWatcher
// ===========================================================================

describe("PolicyWatcher", () => {
  const tmpDir = join(__dirname, "__tmp_policy__");
  const tmpPolicy = join(tmpDir, "test-policy.yaml");

  const policyV1 = `
version: "1.0"
mode: enforce
defaults:
  on_policy_miss: allow
risk_thresholds:
  low_max: 0.3
  medium_max: 0.6
  high_max: 0.8
  critical_max: 1.0
rules:
  - id: deny-empty-tenant
    description: Deny if tenant is empty
    priority: 1
    action: deny
    reason_codes: [EMPTY_TENANT]
    when:
      - field: scope.tenant_id
        operator: eq
        value: ""
`;

  const policyV2 = `
version: "2.0"
mode: enforce
defaults:
  on_policy_miss: deny
risk_thresholds:
  low_max: 0.3
  medium_max: 0.6
  high_max: 0.8
  critical_max: 1.0
rules:
  - id: deny-empty-tenant
    description: Deny if tenant is empty
    priority: 1
    action: deny
    reason_codes: [EMPTY_TENANT]
    when:
      - field: scope.tenant_id
        operator: eq
        value: ""
  - id: allow-search
    description: Allow search
    priority: 10
    action: allow
    reason_codes: [SAFE_SEARCH]
    when:
      - field: operation_type
        operator: eq
        value: search
`;

  beforeAll(() => {
    mkdirSync(tmpDir, { recursive: true });
    writeFileSync(tmpPolicy, policyV1);
  });

  afterAll(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  test("detects and reloads policy changes", () => {
    const config = loadPolicy(tmpPolicy);
    const engine = new PolicyEngine(config);
    expect(engine.config.version).toBe("1.0");

    let reloadedVersion = "";
    const watcher = new PolicyWatcher(engine, {
      policyPath: tmpPolicy,
      pollInterval: 100,
      onReload: (cfg) => {
        reloadedVersion = cfg.version;
      },
    });

    // No change yet
    expect(watcher.checkAndReload()).toBe(false);

    // Write new version
    writeFileSync(tmpPolicy, policyV2);

    // Manually check
    expect(watcher.checkAndReload()).toBe(true);
    expect(reloadedVersion).toBe("2.0");
    expect(engine.config.version).toBe("2.0");
    expect(engine.config.rules).toHaveLength(2);
  });

  test("start/stop lifecycle", () => {
    const config = loadPolicy(tmpPolicy);
    const engine = new PolicyEngine(config);
    const watcher = new PolicyWatcher(engine, {
      policyPath: tmpPolicy,
      pollInterval: 50,
    });

    watcher.start();
    expect(watcher.isRunning).toBe(true);

    watcher.stop();
    expect(watcher.isRunning).toBe(false);
  });

  test("calls onError for invalid policy", () => {
    writeFileSync(tmpPolicy, policyV1); // Reset to valid
    const config = loadPolicy(tmpPolicy);
    const engine = new PolicyEngine(config);

    let errorCaught: Error | null = null;
    const watcher = new PolicyWatcher(engine, {
      policyPath: tmpPolicy,
      onError: (err) => { errorCaught = err; },
    });

    // Write invalid YAML
    writeFileSync(tmpPolicy, "this: is: not: valid: policy: [");
    watcher.checkAndReload();
    expect(errorCaught).not.toBeNull();

    // Restore valid policy for cleanup
    writeFileSync(tmpPolicy, policyV1);
  });
});
