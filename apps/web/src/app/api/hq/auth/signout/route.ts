import { withProd } from '@/server-loader';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Uscita: azzera la sessione e i cookie (solo con HQ_MODE=supabase). */
export async function POST(req: Request): Promise<Response> {
  return withProd((b) => b.handleAuthSignout(req));
}
