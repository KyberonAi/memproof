/**
 * Configuration for the Memproof library.
 *
 * Full parity with the Python MemproofConfig.
 */

/**
 * Full Memproof configuration.
 */
export interface MemproofConfig {
  policyPath: string;
  adapter: string;
  // Attesta approval
  attestaEnabled: boolean;
  attestaUrl: string;
  attestaToken: string;
  // Event ledger
  eventSchemaVersion: string;
  eventStore: string; // "memory" or "sqlite"
  eventDbPath: string;
  // Event signing for tamper evidence
  eventSigningEnabled: boolean;
  eventSigningKey: string;
  // Async event pipeline
  asyncEvents: boolean;
  asyncEventsFlushInterval: number; // seconds
  // Adapter backend settings
  langgraphUrl: string;
  langgraphApiKey: string;
  openaiApiKey: string;
  openaiOrganization: string;
  mcpServerUrl: string;
  // mem0 backend
  mem0ApiKey: string;
  mem0OrgId: string;
  mem0ProjectId: string;
  mem0BaseUrl: string;
}

/**
 * Create a MemproofConfig with defaults, optionally overridden by env vars.
 */
export function loadConfig(
  overrides: Partial<MemproofConfig> = {},
): MemproofConfig {
  const env =
    typeof process !== "undefined" && process.env ? process.env : {};
  return {
    policyPath: overrides.policyPath ?? env.MEMPROOF_POLICY_PATH ?? "memproof.yaml",
    adapter: overrides.adapter ?? env.MEMPROOF_ADAPTER ?? "in_memory",
    attestaEnabled:
      overrides.attestaEnabled ??
      (env.MEMPROOF_ATTESTA_ENABLED ?? "false").toLowerCase() === "true",
    attestaUrl: overrides.attestaUrl ?? env.MEMPROOF_ATTESTA_URL ?? "",
    attestaToken: overrides.attestaToken ?? env.MEMPROOF_ATTESTA_TOKEN ?? "",
    eventSchemaVersion:
      overrides.eventSchemaVersion ??
      env.MEMPROOF_EVENT_SCHEMA_VERSION ??
      "1.0.0",
    eventStore: overrides.eventStore ?? env.MEMPROOF_EVENT_STORE ?? "memory",
    eventDbPath: overrides.eventDbPath ?? env.MEMPROOF_EVENT_DB_PATH ?? "memproof_events.db",
    eventSigningEnabled:
      overrides.eventSigningEnabled ??
      (env.MEMPROOF_EVENT_SIGNING_ENABLED ?? "false").toLowerCase() === "true",
    eventSigningKey: overrides.eventSigningKey ?? env.MEMPROOF_EVENT_SIGNING_KEY ?? "",
    asyncEvents:
      overrides.asyncEvents ??
      (env.MEMPROOF_ASYNC_EVENTS ?? "false").toLowerCase() === "true",
    asyncEventsFlushInterval:
      overrides.asyncEventsFlushInterval ??
      parseFloat(env.MEMPROOF_ASYNC_EVENTS_FLUSH_INTERVAL ?? "0.5"),
    langgraphUrl: overrides.langgraphUrl ?? env.MEMPROOF_LANGGRAPH_URL ?? "",
    langgraphApiKey:
      overrides.langgraphApiKey ?? env.MEMPROOF_LANGGRAPH_API_KEY ?? "",
    openaiApiKey: overrides.openaiApiKey ?? env.MEMPROOF_OPENAI_API_KEY ?? "",
    openaiOrganization:
      overrides.openaiOrganization ??
      env.MEMPROOF_OPENAI_ORGANIZATION ??
      "",
    mcpServerUrl: overrides.mcpServerUrl ?? env.MEMPROOF_MCP_SERVER_URL ?? "",
    mem0ApiKey: overrides.mem0ApiKey ?? env.MEMPROOF_MEM0_API_KEY ?? "",
    mem0OrgId: overrides.mem0OrgId ?? env.MEMPROOF_MEM0_ORG_ID ?? "",
    mem0ProjectId: overrides.mem0ProjectId ?? env.MEMPROOF_MEM0_PROJECT_ID ?? "",
    mem0BaseUrl: overrides.mem0BaseUrl ?? env.MEMPROOF_MEM0_BASE_URL ?? "",
  };
}
