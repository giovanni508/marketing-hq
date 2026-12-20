import { withBackend } from '@/server-loader';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Flusso SSE: argomenti che cambiano ed eventi delle run (Live, feed, presenza). */
export async function GET(req: Request): Promise<Response> {
  return withBackend((b) => b.handleEvents(req));
}
