"""Configuration for Memproof library."""

from __future__ import annotations

import os

from pydantic import BaseModel


class MemproofConfig(BaseModel):
    policy_path: str = "memproof.yaml"
    adapter: str = "in_memory"
    # Attesta approval
    attesta_enabled: bool = False
    attesta_url: str = ""
    attesta_token: str = ""
    # Event ledger
    event_schema_version: str = "1.0.0"
    event_store: str = "memory"  # "memory" or "sqlite"
    event_db_path: str = "memproof_events.db"
    # Event signing for tamper evidence
    event_signing_enabled: bool = False
    event_signing_key: str = ""
    # Async event pipeline
    async_events: bool = False
    async_events_flush_interval: float = 0.5
    # Real adapter backends
    langgraph_url: str = ""
    langgraph_api_key: str = ""
    openai_api_key: str = ""
    openai_organization: str = ""
    mcp_server_url: str = ""
    # mem0 backend
    mem0_api_key: str = ""
    mem0_org_id: str = ""
    mem0_project_id: str = ""
    mem0_base_url: str = ""


def load_config() -> MemproofConfig:
    """Load config from environment or defaults."""
    return MemproofConfig(
        policy_path=os.environ.get("MEMPROOF_POLICY_PATH", "memproof.yaml"),
        adapter=os.environ.get("MEMPROOF_ADAPTER", "in_memory"),
        attesta_enabled=os.environ.get("MEMPROOF_ATTESTA_ENABLED", "false").lower() == "true",
        attesta_url=os.environ.get("MEMPROOF_ATTESTA_URL", ""),
        attesta_token=os.environ.get("MEMPROOF_ATTESTA_TOKEN", ""),
        event_schema_version=os.environ.get("MEMPROOF_EVENT_SCHEMA_VERSION", "1.0.0"),
        event_store=os.environ.get("MEMPROOF_EVENT_STORE", "memory"),
        event_db_path=os.environ.get("MEMPROOF_EVENT_DB_PATH", "memproof_events.db"),
        event_signing_enabled=os.environ.get("MEMPROOF_EVENT_SIGNING_ENABLED", "false").lower() == "true",
        event_signing_key=os.environ.get("MEMPROOF_EVENT_SIGNING_KEY", ""),
        async_events=os.environ.get("MEMPROOF_ASYNC_EVENTS", "false").lower() == "true",
        async_events_flush_interval=float(os.environ.get("MEMPROOF_ASYNC_EVENTS_FLUSH_INTERVAL", "0.5")),
        langgraph_url=os.environ.get("MEMPROOF_LANGGRAPH_URL", ""),
        langgraph_api_key=os.environ.get("MEMPROOF_LANGGRAPH_API_KEY", ""),
        openai_api_key=os.environ.get("MEMPROOF_OPENAI_API_KEY", ""),
        openai_organization=os.environ.get("MEMPROOF_OPENAI_ORGANIZATION", ""),
        mcp_server_url=os.environ.get("MEMPROOF_MCP_SERVER_URL", ""),
        mem0_api_key=os.environ.get("MEMPROOF_MEM0_API_KEY", ""),
        mem0_org_id=os.environ.get("MEMPROOF_MEM0_ORG_ID", ""),
        mem0_project_id=os.environ.get("MEMPROOF_MEM0_PROJECT_ID", ""),
        mem0_base_url=os.environ.get("MEMPROOF_MEM0_BASE_URL", ""),
    )
