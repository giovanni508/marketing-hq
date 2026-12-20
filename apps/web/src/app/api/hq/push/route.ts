import { withBackend } from '@/server-loader';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Notifiche push della persona (iscrizione, scelte, prova): vedi `server/push/actions.ts`. */
export async function POST(req: Request): Promise<Response> {
  return withBackend((b) => b.handlePush(req));
}
