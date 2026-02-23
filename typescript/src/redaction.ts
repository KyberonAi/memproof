/**
 * Content redaction hook for Memproof.
 *
 * Applies configurable redaction patterns to content before persistence
 * and event emission, preventing sensitive data leakage into memory
 * stores and audit logs.
 *
 * Ports the Python ContentRedactor with identical default patterns.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface RedactionPattern {
  /** Regular expression pattern string. */
  regex: string;
  /** Replacement text. */
  replacement: string;
  /** Human-readable name for the pattern. */
  name: string;
}

export interface RedactionInfo {
  /** Pattern name. */
  pattern: string;
  /** Number of matches found. */
  count: number;
}

export interface RedactionResult {
  originalLength: number;
  redactedLength: number;
  redactions: RedactionInfo[];
  wasRedacted: boolean;
}

// ---------------------------------------------------------------------------
// Default patterns (matching risk engine PII/secret detection)
// ---------------------------------------------------------------------------

export const DEFAULT_PATTERNS: RedactionPattern[] = [
  { regex: "\\b\\d{3}-\\d{2}-\\d{4}\\b", replacement: "[SSN_REDACTED]", name: "SSN" },
  {
    regex: "\\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}\\b",
    replacement: "[EMAIL_REDACTED]",
    name: "Email",
  },
  {
    regex: "\\b\\d{4}[\\s-]?\\d{4}[\\s-]?\\d{4}[\\s-]?\\d{4}\\b",
    replacement: "[CARD_REDACTED]",
    name: "CreditCard",
  },
  {
    regex: "\\b(?:\\+?1[-.\\s]?)?\\(?\\d{3}\\)?[-.\\s]?\\d{3}[-.\\s]?\\d{4}\\b",
    replacement: "[PHONE_REDACTED]",
    name: "Phone",
  },
  {
    regex: "(api[_-]?key|secret|token|password|credential)\\s*[:=]\\s*\\S+",
    replacement: "$1: [SECRET_REDACTED]",
    name: "Secret",
  },
  {
    regex: "bearer\\s+[a-zA-Z0-9._\\-]+",
    replacement: "Bearer [TOKEN_REDACTED]",
    name: "BearerToken",
  },
  { regex: "sk-[a-zA-Z0-9]{20,}", replacement: "[APIKEY_REDACTED]", name: "APIKey" },
];

// ---------------------------------------------------------------------------
// ContentRedactor
// ---------------------------------------------------------------------------

export class ContentRedactor {
  private readonly patterns: Array<RedactionPattern & { compiled: RegExp }>;

  constructor(
    customPatterns?: RedactionPattern[],
    options: { useDefaults?: boolean } = {},
  ) {
    const useDefaults = options.useDefaults ?? true;
    const raw: RedactionPattern[] = [];

    if (useDefaults) {
      raw.push(...DEFAULT_PATTERNS);
    }
    if (customPatterns) {
      raw.push(...customPatterns);
    }

    this.patterns = raw.map((p) => ({
      ...p,
      compiled: new RegExp(p.regex, "gi"),
    }));
  }

  /**
   * Apply all patterns to content. Returns [redactedContent, result].
   */
  redact(content: string): [string, RedactionResult] {
    const originalLength = content.length;
    let redacted = content;
    const redactions: RedactionInfo[] = [];

    for (const pattern of this.patterns) {
      // Reset regex state for global flag
      pattern.compiled.lastIndex = 0;
      const matches = redacted.match(pattern.compiled);
      if (matches && matches.length > 0) {
        pattern.compiled.lastIndex = 0;
        redacted = redacted.replace(pattern.compiled, pattern.replacement);
        redactions.push({ pattern: pattern.name, count: matches.length });
      }
    }

    const result: RedactionResult = {
      originalLength,
      redactedLength: redacted.length,
      redactions,
      wasRedacted: redactions.length > 0,
    };

    return [redacted, result];
  }

  /**
   * Add a custom redaction pattern.
   */
  addPattern(pattern: RedactionPattern): void {
    this.patterns.push({
      ...pattern,
      compiled: new RegExp(pattern.regex, "gi"),
    });
  }

  get patternCount(): number {
    return this.patterns.length;
  }
}
