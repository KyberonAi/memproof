/**
 * Memproof TypeScript SDK acceptance tests.
 *
 * Mirrors the Python acceptance test suite to ensure feature parity.
 */

import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Memproof,
  PolicyDeniedError,
  QuarantinedError,
  NotFoundError,
  ConflictError,
  OperationStatus,
  RiskEngine,
  PolicyEngine,
  loadPolicy,
  InMemoryAdapter,
  EventLedger,
  ApprovalBroker,
  QuarantineStore,
  IdempotencyStore,
  Orchestrator,
  OperationType,
  DecisionAction,
  RiskLevel,
  EventType,
  ActorType,
} from "../src/index.js";
import type {
  MemoryScope,
  OperationContext,
} from "../src/index.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const EXAMPLES_DIR = resolve(__dirname, "../../examples");
const POLICY_PATH = resolve(EXAMPLES_DIR, "memproof.yaml");

function scope(overrides: Partial<MemoryScope> = {}): MemoryScope {
  return {
    tenantId: "tenant-1",
    projectId: "project-1",
    agentId: "agent-1",
    ...overrides,
  };
}

function ctx(overrides: Partial<OperationContext> = {}): OperationContext {
  return {
    actorType: ActorType.AGENT,
    actorId: "agent-1",
    source: "langgraph",
    timestamp: new Date(),
    ...overrides,
  };
}

function createMemproof(
  options: ConstructorParameters<typeof Memproof>[0] = {},
): Memproof {
  return new Memproof({ policy: POLICY_PATH, ...options });
}

// ---------------------------------------------------------------------------
// AT-001: Create Memory — Allow Path
// ---------------------------------------------------------------------------

describe("AT-001: Create Memory — Allow Path", () => {
  test("should allow creation of a low-risk memory from trusted source", async () => {
    const mp = createMemproof();
    const result = await mp.remember(
      "User prefers dark mode",
      scope(),
      ctx(),
    );

    expect(result.operationId).toMatch(/^op-/);
    expect(result.status).toBe(OperationStatus.COMMITTED);
    expect(result.memory).toBeDefined();
    expect(result.memory!.content).toBe("User prefers dark mode");
    expect(result.decision.action).toBe(DecisionAction.ALLOW);
    expect(result.riskAssessment).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// AT-002: Create Memory — Deny Path
// ---------------------------------------------------------------------------

describe("AT-002: Create Memory — Deny Path", () => {
  test("should deny creation when tenant scope is empty", async () => {
    const mp = createMemproof();
    await expect(
      mp.remember(
        "some content",
        scope({ tenantId: "" }),
        ctx(),
      ),
    ).rejects.toThrow(PolicyDeniedError);
  });
});

// ---------------------------------------------------------------------------
// AT-003: Require Approval — Approved
// ---------------------------------------------------------------------------

describe("AT-003: Require Approval — Approved", () => {
  test("should pend approval for untrusted medium-risk mutations", async () => {
    const mp = createMemproof();
    const result = await mp.remember(
      "Some content",
      scope(),
      ctx({ source: "unknown_source" }),
    );

    expect(result.status).toBe(OperationStatus.PENDING_APPROVAL);

    // Approve the operation
    const approved = await mp.approve(result.operationId, "reviewer-1");
    expect(approved.status).toBe(OperationStatus.COMMITTED);
  });
});

// ---------------------------------------------------------------------------
// AT-004: Require Approval — Denied
// ---------------------------------------------------------------------------

describe("AT-004: Require Approval — Denied", () => {
  test("should block when approval is denied", async () => {
    const mp = createMemproof();
    const result = await mp.remember(
      "Some content",
      scope(),
      ctx({ source: "unknown_source" }),
    );

    expect(result.status).toBe(OperationStatus.PENDING_APPROVAL);

    // Deny the operation
    const denied = await mp.deny(result.operationId, "reviewer-1");
    expect(denied.status).toBe(OperationStatus.BLOCKED);
  });
});

// ---------------------------------------------------------------------------
// AT-005: Quarantine Path
// ---------------------------------------------------------------------------

describe("AT-005: Quarantine Path", () => {
  test("should quarantine PII content from untrusted sources", async () => {
    const mp = createMemproof();
    await expect(
      mp.remember(
        "SSN is 123-45-6789",
        scope(),
        ctx({ source: "unknown_source" }),
      ),
    ).rejects.toThrow(QuarantinedError);
  });
});

// ---------------------------------------------------------------------------
// AT-006: Idempotency
// ---------------------------------------------------------------------------

describe("AT-006: Idempotency", () => {
  test("same key + same payload returns same result", async () => {
    const mp = createMemproof();
    const key = "idem-test-1";
    const context = ctx();

    const r1 = await mp.remember(
      "Test content",
      scope(),
      context,
      { idempotencyKey: key },
    );
    const r2 = await mp.remember(
      "Test content",
      scope(),
      context,
      { idempotencyKey: key },
    );

    expect(r1.operationId).toBe(r2.operationId);
  });

  test("same key + different payload returns conflict", async () => {
    const mp = createMemproof();
    const key = "idem-test-2";

    await mp.remember("Content A", scope(), ctx(), { idempotencyKey: key });
    await expect(
      mp.remember("Content B", scope(), ctx(), { idempotencyKey: key }),
    ).rejects.toThrow(ConflictError);
  });

  test("same key + nested payload difference returns conflict", async () => {
    const mp = createMemproof();
    const key = "idem-test-nested";

    await mp.remember("Content A", scope(), ctx(), {
      idempotencyKey: key,
      metadata: { profile: { name: "alice", tier: "gold" } },
    });
    await expect(
      mp.remember("Content A", scope(), ctx(), {
        idempotencyKey: key,
        metadata: { profile: { name: "alice", tier: "platinum" } },
      }),
    ).rejects.toThrow(ConflictError);
  });
});

// ---------------------------------------------------------------------------
// AT-007: Update and Delete
// ---------------------------------------------------------------------------

describe("AT-007: Update and Delete", () => {
  test("update follows control path", async () => {
    const mp = createMemproof();
    const created = await mp.remember("Original", scope(), ctx());
    const memoryId = created.memory!.memoryId;

    const updated = await mp.update(memoryId, ctx(), {
      content: "Updated content",
    });
    expect(updated.status).toBe(OperationStatus.COMMITTED);
    expect(updated.decision.action).toBe(DecisionAction.ALLOW);
  });

  test("delete follows control path", async () => {
    const mp = createMemproof();
    const created = await mp.remember("To delete", scope(), ctx());
    const memoryId = created.memory!.memoryId;

    const deleted = await mp.forget(memoryId, ctx());
    expect(deleted.status).toBe(OperationStatus.COMMITTED);
  });
});

// ---------------------------------------------------------------------------
// AT-008: Search
// ---------------------------------------------------------------------------

describe("AT-008: Search", () => {
  test("search returns hits", async () => {
    const mp = createMemproof();
    await mp.remember("Dark mode preference", scope(), ctx());
    await mp.remember("Light mode preference", scope(), ctx());

    const results = await mp.search("dark", scope(), ctx());
    expect(results.hits.length).toBeGreaterThan(0);
    expect(results.hits[0].memory.content).toContain("Dark mode");
  });
});

// ---------------------------------------------------------------------------
// AT-010: Auth Hook Coverage
// ---------------------------------------------------------------------------

describe("AT-010: Auth Hook Coverage", () => {
  test("auth hook denies update and forget operations", async () => {
    const mp = createMemproof({
      authHook: ({ operationType }) => operationType !== "update" && operationType !== "forget",
    });
    const created = await mp.remember("auth seed", scope(), ctx());
    const memoryId = created.memory!.memoryId;

    await expect(
      mp.update(memoryId, ctx(), { content: "blocked update" }),
    ).rejects.toMatchObject({ code: "AUTH_DENIED" });

    await expect(
      mp.forget(memoryId, ctx()),
    ).rejects.toMatchObject({ code: "AUTH_DENIED" });
  });
});

// ---------------------------------------------------------------------------
// AT-009: Response Shape
// ---------------------------------------------------------------------------

describe("AT-009: Response Shape", () => {
  test("create response has all required fields", async () => {
    const mp = createMemproof();
    const result = await mp.remember("Test", scope(), ctx());

    expect(result.operationId).toBeDefined();
    expect(result.status).toBeDefined();
    expect(result.decision).toBeDefined();
    expect(result.decision.action).toBeDefined();
    expect(result.decision.reasonCodes).toBeDefined();
    expect(result.decision.policyVersion).toBeDefined();
  });

  test("not found raises NotFoundError", async () => {
    const mp = createMemproof();
    await expect(mp.get("nonexistent")).rejects.toThrow(NotFoundError);
  });
});

// ---------------------------------------------------------------------------
// Risk Engine Unit Tests
// ---------------------------------------------------------------------------

describe("Risk Engine", () => {
  test("low risk for get/search from trusted source", () => {
    const engine = new RiskEngine();
    const assessment = engine.assess(
      OperationType.GET,
      "test",
      scope(),
      ctx(),
    );
    expect(assessment.level).toBe(RiskLevel.LOW);
    expect(assessment.score).toBeLessThanOrEqual(0.3);
  });

  test("higher risk for forget operation", () => {
    const engine = new RiskEngine();
    const assessment = engine.assess(
      OperationType.FORGET,
      "content to forget",
      scope(),
      ctx(),
    );
    expect(assessment.score).toBeGreaterThan(0.1);
  });

  test("detects PII in content", () => {
    const engine = new RiskEngine();
    const flags = engine.assessContentFlags("SSN: 123-45-6789");
    expect(flags.containsPii).toBe(true);
  });

  test("detects secrets in content", () => {
    const engine = new RiskEngine();
    const flags = engine.assessContentFlags("api_key: sk-abc123def456ghi789jkl");
    expect(flags.containsSecret).toBe(true);
  });

  test("untrusted source increases risk", () => {
    const engine = new RiskEngine();
    const trusted = engine.assess(
      OperationType.REMEMBER,
      "content",
      scope(),
      ctx({ source: "langgraph" }),
    );
    const untrusted = engine.assess(
      OperationType.REMEMBER,
      "content",
      scope(),
      ctx({ source: "random_source" }),
    );
    expect(untrusted.score).toBeGreaterThan(trusted.score);
  });
});

// ---------------------------------------------------------------------------
// Policy Engine Unit Tests
// ---------------------------------------------------------------------------

describe("Policy Engine", () => {
  test("allow safe search from trusted source", () => {
    const config = loadPolicy(POLICY_PATH);
    const engine = new PolicyEngine(config);
    const riskEngine = new RiskEngine();

    const risk = riskEngine.assess(OperationType.SEARCH, "test", scope(), ctx());
    const flags = riskEngine.assessContentFlags("test");

    const decision = engine.evaluate(
      OperationType.SEARCH,
      risk,
      scope(),
      ctx(),
      flags,
      4,
    );
    expect(decision.action).toBe(DecisionAction.ALLOW);
  });

  test("deny empty tenant", () => {
    const config = loadPolicy(POLICY_PATH);
    const engine = new PolicyEngine(config);
    const riskEngine = new RiskEngine();

    const s = scope({ tenantId: "" });
    const risk = riskEngine.assess(OperationType.REMEMBER, "test", s, ctx());
    const flags = riskEngine.assessContentFlags("test");

    const decision = engine.evaluate(
      OperationType.REMEMBER,
      risk,
      s,
      ctx(),
      flags,
      4,
    );
    expect(decision.action).toBe(DecisionAction.DENY);
  });
});

// ---------------------------------------------------------------------------
// Adapter Conformance Tests
// ---------------------------------------------------------------------------

describe("InMemoryAdapter", () => {
  test("CRUD operations", async () => {
    const adapter = new InMemoryAdapter();
    const now = new Date();

    const memory = await adapter.createMemory({
      memoryId: "test-1",
      content: "Test content",
      tags: ["test"],
      scope: scope(),
      createdAt: now,
      updatedAt: now,
    });
    expect(memory.memoryId).toBe("test-1");

    const fetched = await adapter.getMemory("test-1");
    expect(fetched).toBeDefined();
    expect(fetched!.content).toBe("Test content");

    const updated = await adapter.updateMemory("test-1", { content: "Updated" });
    expect(updated.content).toBe("Updated");

    const deleted = await adapter.deleteMemory("test-1");
    expect(deleted).toBe(true);

    const gone = await adapter.getMemory("test-1");
    expect(gone).toBeUndefined();
  });

  test("search finds matches", async () => {
    const adapter = new InMemoryAdapter();
    const now = new Date();

    await adapter.createMemory({
      memoryId: "m1",
      content: "Dark mode preference",
      tags: [],
      scope: scope(),
      createdAt: now,
      updatedAt: now,
    });

    const results = await adapter.searchMemories(
      "dark",
      { tenant_id: "tenant-1", project_id: "project-1", agent_id: "agent-1" },
    );
    expect(results.length).toBe(1);
    expect(results[0].score).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Event Ledger Tests
// ---------------------------------------------------------------------------

describe("EventLedger", () => {
  test("emit creates events with schema version", () => {
    const ledger = new EventLedger("1.0.0");
    const event = ledger.emit("op-1", EventType.RECEIVED, scope());

    expect(event.eventId).toMatch(/^evt-/);
    expect(event.schemaVersion).toBe("1.0.0");
    expect(event.operationId).toBe("op-1");
    expect(event.eventType).toBe(EventType.RECEIVED);
  });

  test("query filters by operation ID", () => {
    const ledger = new EventLedger();
    ledger.emit("op-1", EventType.RECEIVED, scope());
    ledger.emit("op-2", EventType.RECEIVED, scope());
    ledger.emit("op-1", EventType.COMMITTED, scope());

    const { events } = ledger.query({ operationId: "op-1" });
    expect(events.length).toBe(2);
  });
});
