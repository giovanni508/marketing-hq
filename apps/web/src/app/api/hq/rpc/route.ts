import { loadBackend } from '@/server-loader';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Chiamate del browser al livello server (modalità simulata: `BackendDataSource`). */
export async function POST(req: Request): Promise<Response> {
  return (await loadBackend()).handleRpc(req);
}
