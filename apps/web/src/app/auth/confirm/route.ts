import { withProd } from '@/server-loader';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Link ricevuto via email (token_hash) (solo con HQ_MODE=supabase). */
export async function GET(req: Request): Promise<Response> {
  return withProd((b) => b.handleAuthConfirm(req));
}
