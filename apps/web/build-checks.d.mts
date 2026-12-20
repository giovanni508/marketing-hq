export function jwtRoleOf(key: string): string | null;
export function looksLikeServiceRoleKey(key: string | null | undefined): boolean;
export function assertPublicSupabaseKey(env: Record<string, string | undefined>): void;
export const TRACING_EXCLUDES: Record<string, string[]>;
