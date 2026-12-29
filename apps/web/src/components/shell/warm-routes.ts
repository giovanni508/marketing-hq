import { warm } from '@/data/query-cache';
import type { DataSource } from '@/data/source';
import type { Id } from '@/data/types';

/**
 * Cosa legge ogni schermata appena si apre. Si legge in anticipo quando il puntatore (o il focus) arriva sulla sua
 * voce del menu: al clic i dati ci sono già. La chiave è la chiamata stessa, quindi la schermata usa proprio questi.
 */
const READS: Record<string, (ds: DataSource, ws: Id, client: Id | null) => void> = {
  '/caverna': (ds, ws, c) => warm(ds, (d) => d.getCave(ws, c)),
  '/piani': (ds, ws) => warm(ds, (d) => d.listSocialPlans(ws)),
  '/officina': (ds, ws) => warm(ds, (d) => d.listRuns(ws)),
  '/approvazioni': (ds, ws) => warm(ds, (d) => d.listDrafts(ws)),
  '/clienti': (ds, ws) => warm(ds, (d) => d.listClients(ws)),
  '/chat': (ds, ws) => warm(ds, (d) => d.listChatChannels(ws)),
  '/live': (ds, ws) => warm(ds, (d) => d.listRuns(ws)),
  '/connessioni': (ds, ws) => {
    warm(ds, (d) => d.listConnectors(ws));
    warm(ds, (d) => d.getConnectionsMatrix(ws, null));
  },
  '/collega-claude': (ds, ws) => warm(ds, (d) => d.getConnectionsMatrix(ws, null)),
  '/costi': (ds, ws) => warm(ds, (d) => d.getCosts(ws)),
  '/apprendimento': (ds, ws) => warm(ds, (d) => d.getLearning(ws)),
  '/skill': (ds, ws) => warm(ds, (d) => d.listSkills(ws)),
  '/team': (ds, ws) => warm(ds, (d) => d.getTeam(ws)),
};

export function warmRoute(ds: DataSource, href: string, workspaceId: Id | null, clientId: Id | null): void {
  if (!workspaceId) return;
  READS[href]?.(ds, workspaceId, clientId);
}
