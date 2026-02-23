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
    # Trailproof audit trail
    event_schema_version: str = "1.0.0"
    trail_store: str = "memory"  # "memory" or "jsonl"
    trail_store_path: str | None = None
    trail_signing_key: str | None = None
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
    trail_store_path_env = os.environ.get("MEMPROOF_TRAIL_STORE_PATH")
    trail_signing_key_env = os.environ.get("MEMPROOF_TRAIL_SIGNING_KEY")
    return MemproofConfig(
        policy_path=os.environ.get("MEMPROOF_POLICY_PATH", "memproof.yaml"),
        adapter=os.environ.get("MEMPROOF_ADAPTER", "in_memory"),
        attesta_enabled=os.environ.get("MEMPROOF_ATTESTA_ENABLED", "false").lower() == "true",
        attesta_url=os.environ.get("MEMPROOF_ATTESTA_URL", ""),
        attesta_token=os.environ.get("MEMPROOF_ATTESTA_TOKEN", ""),
        event_schema_version=os.environ.get("MEMPROOF_EVENT_SCHEMA_VERSION", "1.0.0"),
        trail_store=os.environ.get("MEMPROOF_TRAIL_STORE", "memory"),
        trail_store_path=trail_store_path_env if trail_store_path_env else None,
        trail_signing_key=trail_signing_key_env if trail_signing_key_env else None,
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
