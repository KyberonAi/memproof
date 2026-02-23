"""Policy hot-reload watcher for Memproof.

Watches the YAML policy file for changes and reloads rules without
restarting the process. Uses filesystem polling for portability
(no platform-specific dependencies like inotify or FSEvents).

Usage:
    from memproof.policy.hot_reload import PolicyWatcher

    watcher = PolicyWatcher(policy_engine, "memproof.yaml")
    watcher.start()

    # On shutdown:
    watcher.stop()
"""

from __future__ import annotations

import hashlib
import logging
import threading
from pathlib import Path
from typing import Callable

from .engine import PolicyConfig, PolicyEngine, load_policy

logger = logging.getLogger("memproof.policy.hot_reload")


class PolicyWatcher:
    """File-watching policy reloader with SHA-256 change detection."""

    def __init__(
        self,
        policy_engine: PolicyEngine,
        policy_path: str,
        schema_path: str | None = None,
        poll_interval: float = 2.0,
        on_reload: Callable[[PolicyConfig], None] | None = None,
        on_error: Callable[[Exception], None] | None = None,
    ) -> None:
        self._engine = policy_engine
        self._policy_path = policy_path
        self._schema_path = schema_path
        self._poll_interval = poll_interval
        self._on_reload = on_reload
        self._on_error = on_error
        self._last_hash: str | None = None
        self._timer: threading.Timer | None = None
        self._running = False

        # Compute initial hash
        self._last_hash = self._file_hash()

    def start(self) -> None:
        """Start the background polling loop."""
        if self._running:
            return
        self._running = True
        self._schedule_poll()
        logger.info("Policy watcher started for %s (interval=%.1fs)", self._policy_path, self._poll_interval)

    def stop(self) -> None:
        """Stop the background polling loop."""
        self._running = False
        if self._timer:
            self._timer.cancel()
            self._timer = None
        logger.info("Policy watcher stopped")

    def check_and_reload(self) -> bool:
        """Manually check for changes and reload if needed. Returns True if reloaded."""
        current_hash = self._file_hash()
        if current_hash is None:
            return False

        if current_hash == self._last_hash:
            return False

        try:
            new_config = load_policy(self._policy_path, self._schema_path)
            self._engine.config = new_config
            self._last_hash = current_hash
            logger.info("Policy reloaded (version=%s, %d rules)", new_config.version, len(new_config.rules))
            if self._on_reload:
                self._on_reload(new_config)
            return True
        except Exception as e:
            logger.error("Policy reload failed: %s", e)
            if self._on_error:
                self._on_error(e)
            return False

    @property
    def is_running(self) -> bool:
        return self._running

    def _file_hash(self) -> str | None:
        """Compute SHA-256 hash of the policy file."""
        try:
            content = Path(self._policy_path).read_bytes()
            return hashlib.sha256(content).hexdigest()
        except FileNotFoundError:
            return None

    def _schedule_poll(self) -> None:
        if not self._running:
            return
        self._timer = threading.Timer(self._poll_interval, self._poll)
        self._timer.daemon = True
        self._timer.start()

    def _poll(self) -> None:
        if not self._running:
            return
        try:
            self.check_and_reload()
        except Exception as e:
            logger.exception("Policy watcher poll error: %s", e)
        finally:
            self._schedule_poll()
