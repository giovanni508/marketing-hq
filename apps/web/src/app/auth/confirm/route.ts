import { withProd } from '@/server-loader';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Link ricevuto via email (token_hash): mostra la pagina con il pulsante, non apre la sessione (solo con HQ_MODE=supabase). */
export async function GET(req: Request): Promise<Response> {
  return withProd((b) => b.handleAuthConfirm(req));
}

/** Il clic sul pulsante: verifica il link e apre la sessione (solo dalla stessa origine). */
export async function POST(req: Request): Promise<Response> {
  return withProd((b) => b.handleAuthConfirmPost(req));
}
