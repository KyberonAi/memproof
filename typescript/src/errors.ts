/**
 * Canonical error codes and exception classes for Memproof.
 */

/**
 * Base error class for all Memproof errors.
 */
export class MemproofError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "MemproofError";
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends MemproofError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("VALIDATION_ERROR", message, details);
    this.name = "ValidationError";
  }
}

export class NotFoundError extends MemproofError {
  constructor(message = "Not found") {
    super("NOT_FOUND", message);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends MemproofError {
  constructor(message = "Conflict", details?: Record<string, unknown>) {
    super("CONFLICT", message, details);
    this.name = "ConflictError";
  }
}

export class PolicyDeniedError extends MemproofError {
  constructor(
    message = "Operation denied by policy rule.",
    details?: Record<string, unknown>,
  ) {
    super("POLICY_DENIED", message, details);
    this.name = "PolicyDeniedError";
  }
}

export class QuarantinedError extends MemproofError {
  constructor(
    message = "Operation quarantined.",
    details?: Record<string, unknown>,
  ) {
    super("QUARANTINED", message, details);
    this.name = "QuarantinedError";
  }
}

export class ApprovalDeniedError extends MemproofError {
  constructor(
    message = "Approval denied.",
    details?: Record<string, unknown>,
  ) {
    super("APPROVAL_DENIED", message, details);
    this.name = "ApprovalDeniedError";
  }
}

export class ProviderUnavailableError extends MemproofError {
  constructor(message = "Provider unavailable") {
    super("PROVIDER_UNAVAILABLE", message);
    this.name = "ProviderUnavailableError";
  }
}

export class InternalError extends MemproofError {
  constructor(message = "Internal error") {
    super("INTERNAL_ERROR", message);
    this.name = "InternalError";
  }
}
