export type MemoryErrorCode =
  'invalid_input' | 'not_found' | 'forbidden' | 'privacy' | 'archived' | 'storage';

export class MemoryError extends Error {
  readonly code: MemoryErrorCode;
  constructor(code: MemoryErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'MemoryError';
    this.code = code;
  }
}
