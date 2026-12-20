import { withProd } from '@/server-loader';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Ritorno da Google (PKCE) (solo con HQ_MODE=supabase). */
export async function GET(req: Request): Promise<Response> {
  return withProd((b) => b.handleAuthCallback(req));
}
