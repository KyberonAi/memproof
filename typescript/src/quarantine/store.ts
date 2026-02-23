/**
 * Quarantine store for blocked mutation payloads.
 */

/**
 * A quarantined entry.
 */
export interface QuarantineEntry {
  operationId: string;
  payload: Record<string, unknown>;
  reasonCodes: string[];
  createdAt: Date;
  reviewed: boolean;
  reviewNotes?: string;
}

export class QuarantineStore {
  private readonly entries = new Map<string, QuarantineEntry>();

  /**
   * Store a quarantined operation payload.
   */
  store(
    operationId: string,
    payload: Record<string, unknown>,
    reasonCodes: string[],
  ): QuarantineEntry {
    const entry: QuarantineEntry = {
      operationId,
      payload,
      reasonCodes,
      createdAt: new Date(),
      reviewed: false,
    };
    this.entries.set(operationId, entry);
    return entry;
  }

  get(operationId: string): QuarantineEntry | undefined {
    return this.entries.get(operationId);
  }

  listPending(): QuarantineEntry[] {
    return [...this.entries.values()].filter((e) => !e.reviewed);
  }

  markReviewed(operationId: string, notes?: string): boolean {
    const entry = this.entries.get(operationId);
    if (!entry) return false;
    entry.reviewed = true;
    entry.reviewNotes = notes;
    return true;
  }

  clear(): void {
    this.entries.clear();
  }
}
