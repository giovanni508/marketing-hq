import { withProd } from '@/server-loader';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Manda il link di accesso via email (solo con HQ_MODE=supabase). */
export async function POST(req: Request): Promise<Response> {
  return withProd((b) => b.handleAuthEmail(req));
}
