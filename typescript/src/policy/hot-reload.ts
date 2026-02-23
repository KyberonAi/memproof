/**
 * Policy hot-reload watcher for Memproof.
 *
 * Watches the YAML policy file for changes and reloads rules without
 * restarting the process. Uses filesystem polling for portability.
 *
 * Ports the Python PolicyWatcher with identical semantics.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PolicyConfig, PolicyEngine } from "./engine.js";
import { loadPolicy } from "./engine.js";

export interface PolicyWatcherOptions {
  /** Path to the YAML policy file. */
  policyPath: string;
  /** Path to the JSON schema for validation (optional). */
  schemaPath?: string;
  /** Poll interval in milliseconds (default: 2000). */
  pollInterval?: number;
  /** Callback invoked on successful reload. */
  onReload?: (config: PolicyConfig) => void;
  /** Callback invoked on reload error. */
  onError?: (error: Error) => void;
}

export class PolicyWatcher {
  private readonly engine: PolicyEngine;
  private readonly policyPath: string;
  private readonly schemaPath?: string;
  private readonly pollInterval: number;
  private readonly onReload?: (config: PolicyConfig) => void;
  private readonly onError?: (error: Error) => void;

  private lastHash: string | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private _running = false;

  constructor(engine: PolicyEngine, options: PolicyWatcherOptions) {
    this.engine = engine;
    this.policyPath = options.policyPath;
    this.schemaPath = options.schemaPath;
    this.pollInterval = options.pollInterval ?? 2000;
    this.onReload = options.onReload;
    this.onError = options.onError;

    // Compute initial hash
    this.lastHash = this.fileHash();
  }

  /**
   * Start the background polling loop.
   */
  start(): void {
    if (this._running) return;
    this._running = true;
    this.timer = setInterval(() => this.poll(), this.pollInterval);
    // Prevent timer from keeping the process alive
    if (this.timer && typeof this.timer === "object" && "unref" in this.timer) {
      this.timer.unref();
    }
  }

  /**
   * Stop the background polling loop.
   */
  stop(): void {
    this._running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  /**
   * Manually check for changes and reload if needed. Returns true if reloaded.
   */
  checkAndReload(): boolean {
    const currentHash = this.fileHash();
    if (!currentHash) return false;
    if (currentHash === this.lastHash) return false;

    try {
      const newConfig = loadPolicy(this.policyPath, this.schemaPath);
      // Update the engine's config in place
      (this.engine as any).config = newConfig;
      this.lastHash = currentHash;

      if (this.onReload) {
        this.onReload(newConfig);
      }
      return true;
    } catch (e) {
      if (this.onError) {
        this.onError(e instanceof Error ? e : new Error(String(e)));
      }
      return false;
    }
  }

  get isRunning(): boolean {
    return this._running;
  }

  // -- Private helpers -------------------------------------------------------

  private fileHash(): string | undefined {
    try {
      const content = readFileSync(this.policyPath);
      return createHash("sha256").update(content).digest("hex");
    } catch {
      return undefined;
    }
  }

  private poll(): void {
    if (!this._running) return;
    try {
      this.checkAndReload();
    } catch {
      // Swallow unexpected errors to keep the watcher alive
    }
  }
}
