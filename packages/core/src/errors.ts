export type ErrorCode =
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'PATH_OUTSIDE_WORKSPACE'
  | 'CONFIRMATION_REQUIRED'
  | 'DEPENDENCY_MISSING'
  | 'UNSUPPORTED_FEATURE'
  | 'RENDER_FAILED'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'IO_ERROR'
  | 'NO_PROJECT_OPEN';

/** Error carrying a machine-readable code and an actionable hint for the agent or user. */
export class MgmError extends Error {
  readonly code: ErrorCode;
  readonly hint: string | undefined;
  readonly details: unknown;

  constructor(code: ErrorCode, message: string, options: { hint?: string; details?: unknown; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'MgmError';
    this.code = code;
    this.hint = options.hint;
    this.details = options.details;
  }

  toJSON(): { code: ErrorCode; message: string; hint?: string; details?: unknown } {
    return {
      code: this.code,
      message: this.message,
      ...(this.hint ? { hint: this.hint } : {}),
      ...(this.details === undefined ? {} : { details: this.details }),
    };
  }
}

export function notFound(what: string, id: string, available: string[] = []): MgmError {
  const list = available.slice(0, 30);
  return new MgmError('NOT_FOUND', `${what} "${id}" not found`, {
    hint: list.length ? `Available ${what.toLowerCase()} ids: ${list.join(', ')}` : `No ${what.toLowerCase()}s exist yet.`,
  });
}

export function toMgmError(err: unknown): MgmError {
  if (err instanceof MgmError) return err;
  if (err instanceof Error) return new MgmError('IO_ERROR', err.message, { cause: err });
  return new MgmError('IO_ERROR', String(err));
}
