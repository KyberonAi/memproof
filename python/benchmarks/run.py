"""Phase 3 baseline benchmark runner for Memproof Python SDK."""

from __future__ import annotations

import argparse
import asyncio
import json
import platform
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from memproof import Memproof


def percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    sorted_values = sorted(values)
    pos = (len(sorted_values) - 1) * p
    lower = int(pos)
    upper = min(lower + 1, len(sorted_values) - 1)
    if lower == upper:
        return sorted_values[lower]
    weight = pos - lower
    return (sorted_values[lower] * (1 - weight)) + (sorted_values[upper] * weight)


def summarize(operation: str, values: list[float]) -> dict[str, float | int | str]:
    total_ms = sum(values)
    return {
        "operation": operation,
        "iterations": len(values),
        "total_ms": round(total_ms, 3),
        "p50_ms": round(percentile(values, 0.50), 3),
        "p95_ms": round(percentile(values, 0.95), 3),
        "p99_ms": round(percentile(values, 0.99), 3),
        "throughput_ops_sec": round((len(values) / total_ms) * 1000, 2) if total_ms else 0.0,
    }


def bench_scope() -> dict[str, str]:
    return {
        "tenant_id": "bench-tenant",
        "project_id": "bench-project",
        "agent_id": "bench-agent",
    }


def bench_context() -> dict[str, object]:
    return {
        "actor_type": "agent",
        "actor_id": "bench-agent",
        "source": "langgraph",
        "timestamp": datetime.now(timezone.utc),
    }


async def timed(coro_factory: Callable[[], asyncio.Future[object] | asyncio.Task[object] | object]) -> float:
    start = time.perf_counter()
    result = coro_factory()
    if asyncio.iscoroutine(result):
        await result
    end = time.perf_counter()
    return (end - start) * 1000


async def run(iterations: int, warmup: int, out_path: Path) -> None:
    root_dir = Path(__file__).resolve().parents[2]
    policy_path = root_dir / "examples" / "memproof.yaml"
    mp = Memproof(policy=str(policy_path), adapter="in_memory")

    remember_ids: list[str] = []
    remember_lat: list[float] = []
    update_lat: list[float] = []
    search_lat: list[float] = []
    forget_lat: list[float] = []

    try:
        for i in range(warmup):
            created = await mp.remember(f"warmup-memory-{i}", bench_scope(), bench_context())
            if created.memory:
                await mp.forget(created.memory.memory_id, bench_context())

        for i in range(iterations):
            start = time.perf_counter()
            created = await mp.remember(
                f"phase3 bench remember content {i}",
                bench_scope(),
                bench_context(),
            )
            remember_lat.append((time.perf_counter() - start) * 1000)
            if created.memory:
                remember_ids.append(created.memory.memory_id)

        for i, memory_id in enumerate(remember_ids):
            ms = await timed(
                lambda: mp.update(
                    memory_id,
                    bench_context(),
                    content=f"phase3 bench updated content {i}",
                )
            )
            update_lat.append(ms)

        for _ in range(iterations):
            ms = await timed(
                lambda: mp.search(
                    "updated content",
                    bench_scope(),
                    bench_context(),
                    limit=20,
                )
            )
            search_lat.append(ms)

        for memory_id in remember_ids:
            ms = await timed(lambda: mp.forget(memory_id, bench_context()))
            forget_lat.append(ms)

        report = {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "platform": platform.platform(),
            "python_version": sys.version.split()[0],
            "iterations": iterations,
            "warmup": warmup,
            "results": {
                "remember": summarize("remember", remember_lat),
                "update": summarize("update", update_lat),
                "search": summarize("search", search_lat),
                "forget": summarize("forget", forget_lat),
            },
        }
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(report, indent=2))
        print(f"Wrote benchmark report: {out_path}")
        print(json.dumps(report["results"], indent=2))
    finally:
        await mp.stop()


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Memproof Python baseline benchmarks")
    parser.add_argument("--iterations", type=int, default=250)
    parser.add_argument("--warmup", type=int, default=25)
    parser.add_argument(
        "--output",
        type=Path,
        default=Path(__file__).resolve().parent / "results" / "python-baseline.json",
    )
    args = parser.parse_args()
    asyncio.run(run(args.iterations, args.warmup, args.output))


if __name__ == "__main__":
    main()
