#!/usr/bin/env node

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { ActorType, Memproof } from "../dist/esm/index.js";

function parseArg(name, fallback) {
  const idx = process.argv.indexOf(name);
  if (idx >= 0 && idx + 1 < process.argv.length) {
    const parsed = Number(process.argv[idx + 1]);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return fallback;
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * p;
  const lower = Math.floor(pos);
  const upper = Math.ceil(pos);
  if (lower === upper) return sorted[lower];
  const weight = pos - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function summarize(op, values) {
  const totalMs = values.reduce((sum, v) => sum + v, 0);
  return {
    operation: op,
    iterations: values.length,
    total_ms: Number(totalMs.toFixed(3)),
    p50_ms: Number(percentile(values, 0.5).toFixed(3)),
    p95_ms: Number(percentile(values, 0.95).toFixed(3)),
    p99_ms: Number(percentile(values, 0.99).toFixed(3)),
    throughput_ops_sec: Number(((values.length / totalMs) * 1000).toFixed(2)),
  };
}

async function timeIt(fn) {
  const start = performance.now();
  await fn();
  return performance.now() - start;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = resolve(__dirname, "..", "..");
const policyPath = resolve(rootDir, "examples", "memproof.yaml");
const outPath = resolve(__dirname, "results", "typescript-baseline.json");
const iterations = parseArg("--iterations", 250);
const warmup = parseArg("--warmup", 25);

const scope = {
  tenantId: "bench-tenant",
  projectId: "bench-project",
  agentId: "bench-agent",
};
const context = () => ({
  actorType: ActorType.AGENT,
  actorId: "bench-agent",
  source: "langgraph",
  timestamp: new Date(),
});

const mp = new Memproof({ policy: policyPath, adapter: "in_memory" });

try {
  const rememberIds = [];
  const rememberLat = [];
  const updateLat = [];
  const searchLat = [];
  const forgetLat = [];

  for (let i = 0; i < warmup; i++) {
    const r = await mp.remember(
      `warmup-memory-${i}`,
      scope,
      context(),
    );
    if (r.memory?.memoryId) {
      await mp.forget(r.memory.memoryId, context());
    }
  }

  for (let i = 0; i < iterations; i++) {
    const ms = await timeIt(async () => {
      const result = await mp.remember(
        `phase3 bench remember content ${i}`,
        scope,
        context(),
      );
      if (result.memory?.memoryId) {
        rememberIds.push(result.memory.memoryId);
      }
    });
    rememberLat.push(ms);
  }

  for (let i = 0; i < rememberIds.length; i++) {
    const memoryId = rememberIds[i];
    const ms = await timeIt(async () => {
      await mp.update(memoryId, context(), {
        content: `phase3 bench updated content ${i}`,
      });
    });
    updateLat.push(ms);
  }

  for (let i = 0; i < iterations; i++) {
    const ms = await timeIt(async () => {
      await mp.search("updated content", scope, context(), { limit: 20 });
    });
    searchLat.push(ms);
  }

  for (const memoryId of rememberIds) {
    const ms = await timeIt(async () => {
      await mp.forget(memoryId, context());
    });
    forgetLat.push(ms);
  }

  const report = {
    generated_at: new Date().toISOString(),
    platform: process.platform,
    node_version: process.version,
    iterations,
    warmup,
    results: {
      remember: summarize("remember", rememberLat),
      update: summarize("update", updateLat),
      search: summarize("search", searchLat),
      forget: summarize("forget", forgetLat),
    },
  };

  mkdirSync(resolve(__dirname, "results"), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`Wrote benchmark report: ${outPath}`);
  console.log(JSON.stringify(report.results, null, 2));
} finally {
  mp.stop();
}
