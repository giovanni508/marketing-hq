import { withProd } from '@/server-loader';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Token di accesso per Supabase Realtime (solo con HQ_MODE=supabase). */
export async function GET(req: Request): Promise<Response> {
  return withProd((b) => b.handleRealtimeToken(req));
}
