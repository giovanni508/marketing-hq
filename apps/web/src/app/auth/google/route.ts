import { withProd } from '@/server-loader';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Parte l’accesso con Google (solo con HQ_MODE=supabase). */
export async function GET(req: Request): Promise<Response> {
  return withProd((b) => b.handleAuthGoogle(req));
}
