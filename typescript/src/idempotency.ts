/**
 * Idempotency key store for mutation operations.
 *
 * SHA-256 body hash comparison ensures same key + same body returns
 * the cached response, while same key + different body returns conflict.
 */

import { createHash } from "node:crypto";
import { canonicalJsonString } from "./utils/canonical-json.js";

export class IdempotencyStore {
  /** key -> [bodyHash, cachedResponse] */
  private readonly entries = new Map<string, [string, unknown]>();

  private hashBody(body: Record<string, unknown>): string {
    const canonical = canonicalJsonString(body);
    return createHash("sha256").update(canonical).digest("hex");
  }

  /**
   * Check idempotency.
   *
   * @returns [isDuplicate, cachedResponse]
   *   - [false, undefined] — first time seeing this key
   *   - [true, response]   — duplicate with same body, return cached
   *   - [true, undefined]  — conflict: same key, different body
   */
  check(
    key: string,
    body: Record<string, unknown>,
  ): [boolean, unknown] {
    const entry = this.entries.get(key);
    if (!entry) return [false, undefined];

    const [storedHash, storedResponse] = entry;
    const currentHash = this.hashBody(body);

    if (storedHash !== currentHash) {
      return [true, undefined]; // conflict: different body
    }
    return [true, storedResponse]; // duplicate: same body
  }

  /**
   * Store an idempotency record.
   */
  store(
    key: string,
    body: Record<string, unknown>,
    response: unknown,
  ): void {
    this.entries.set(key, [this.hashBody(body), response]);
  }

  clear(): void {
    this.entries.clear();
  }
}
