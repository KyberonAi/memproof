/**
 * Event signature module for tamper-evident event payload integrity.
 *
 * Uses HMAC-SHA256 to sign event payloads, providing tamper evidence
 * beyond the append-only ledger. Each event's full JSON representation
 * is signed with a configurable secret key.
 *
 * Ports the Python EventSigner with identical algorithm and format.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { canonicalJsonString } from "../utils/canonical-json.js";

export class EventSigner {
  static readonly ALGORITHM = "hmac-sha256";

  private readonly key: Buffer;

  constructor(signingKey: string) {
    if (!signingKey) {
      throw new Error("signingKey must not be empty");
    }
    this.key = Buffer.from(signingKey, "utf-8");
  }

  /**
   * Produce an HMAC-SHA256 signature of the canonical JSON payload.
   */
  sign(eventData: Record<string, unknown>): string {
    const canonical = canonicalJsonString(eventData);
    const sig = createHmac("sha256", this.key)
      .update(canonical, "utf-8")
      .digest("hex");
    return `${EventSigner.ALGORITHM}:${sig}`;
  }

  /**
   * Verify a previously-produced signature against event data.
   */
  verify(eventData: Record<string, unknown>, signature: string): boolean {
    if (!signature.includes(":")) {
      return false;
    }
    const [algo] = signature.split(":", 1);
    if (algo !== EventSigner.ALGORITHM) {
      return false;
    }
    const expected = this.sign(eventData);
    // Use timing-safe comparison to prevent timing attacks
    const expectedBuf = Buffer.from(expected, "utf-8");
    const signatureBuf = Buffer.from(signature, "utf-8");
    if (expectedBuf.length !== signatureBuf.length) {
      return false;
    }
    return timingSafeEqual(expectedBuf, signatureBuf);
  }
}
