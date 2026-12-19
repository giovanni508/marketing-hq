export type DriveErrorCode =
  'not_found' | 'not_a_folder' | 'forbidden' | 'invalid_input' | 'auth' | 'unsupported';

export class DriveError extends Error {
  readonly code: DriveErrorCode;
  constructor(code: DriveErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DriveError';
    this.code = code;
  }
}
