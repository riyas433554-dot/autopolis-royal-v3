export class NotFoundError extends Error {
  constructor(message) { super(message); this.name = 'NotFoundError'; this.code = 'NOT_FOUND'; }
}
export class ConflictError extends Error {
  constructor(message) { super(message); this.name = 'ConflictError'; this.code = 'CONFLICT'; }
}
export class AuthorizationError extends Error {
  constructor(message) { super(message); this.name = 'AuthorizationError'; this.code = 'AUTHORIZATION_ERROR'; }
}
export class IdempotencyError extends Error {
  constructor(message) { super(message); this.name = 'IdempotencyError'; this.code = 'IDEMPOTENCY_ERROR'; }
}
export class ValidationError extends Error {
  constructor(message) { super(message); this.name = 'ValidationError'; this.code = 'VALIDATION_ERROR'; }
}
