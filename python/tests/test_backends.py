"""Tests for real adapter backends (interface/shape tests)."""

from __future__ import annotations

from memproof.adapters.langgraph_backend import LangGraphBackend
from memproof.adapters.openai_sessions_backend import OpenAISessionsBackend
from memproof.adapters.mcp_memory_backend import MCPMemoryBackend


class TestBackendParity:
    def test_all_backends_have_crud_methods(self):
        required = {"create", "update", "delete", "get", "search"}
        assert required.issubset(set(dir(LangGraphBackend())))
        assert required.issubset(set(dir(OpenAISessionsBackend())))
        assert required.issubset(set(dir(MCPMemoryBackend())))

    def test_langgraph_defaults(self):
        b = LangGraphBackend()
        assert b._base_url == "http://localhost:8123"

    def test_openai_defaults(self):
        b = OpenAISessionsBackend()
        assert b.BASE_URL == "https://api.openai.com/v1"

    def test_mcp_defaults(self):
        b = MCPMemoryBackend()
        assert b._base_url == "http://localhost:3333"
