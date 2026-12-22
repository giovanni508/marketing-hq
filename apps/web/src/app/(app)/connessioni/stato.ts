import type { ConnectionsMatrix, ConnectorView, Id } from '@/data/types';
import { type ClaudeLink, claudeLinkOf, myAgents } from '@/lib/collega-claude';

export interface Mine {
  /** Quanti dei miei agenti aspettano ogni servizio (id del connettore). */
  needed: ReadonlyMap<string, number>;
  /** Il mio computer e il mio Claude, giudicati come in Collega Claude. */
  claude: ClaudeLink | null;
}

/**
 * Cosa manca a chi guarda. Senza computer la matrice non elenca i servizi che mancano (li conosce solo il computer):
 * ciò che aspettano tutti gli agenti è Claude.
 */
export function mineOf(m: ConnectionsMatrix, userId: Id, nowMs: number): Mine {
  const me = m.people.find((p) => p.userId === userId);
  const claude = me ? claudeLinkOf(me, nowMs) : null;
  const { waiting } = myAgents(m, userId);
  const needed = new Map<string, number>();
  if (claude?.kind === 'none') needed.set('claude', waiting.length);
  for (const a of waiting) for (const x of a.missing) needed.set(x.id, (needed.get(x.id) ?? 0) + 1);
  return { needed, claude };
}

/** `listConnectors` dà Claude sempre verde: la spia vera è quella del computer di chi guarda. */
export function withMyClaude(list: ConnectorView[], claude: ClaudeLink | null): ConnectorView[] {
  if (claude?.kind !== 'none' && claude?.kind !== 'claude_issue') return list;
  const { light, detail } = claude;
  return list.map((c) => (c.id === 'claude' ? { ...c, light, detail } : c));
}

/**
 * Chi apre Connessioni vuole sapere cosa non funziona. Da sistemare: ciò che dà errore o avviso, l'account sbagliato,
 * e il servizio non collegato che serve a un agente (`needed`: id del connettore, quanti agenti lo aspettano).
 */
export function splitServices(list: ConnectorView[], needed: ReadonlyMap<string, number>) {
  const toFix: ConnectorView[] = [];
  const ok: ConnectorView[] = [];
  const off: ConnectorView[] = [];
  for (const c of list) {
    if (c.light === 'red' || c.light === 'yellow' || c.accountMismatch) toFix.push(c);
    else if (c.light === 'green') ok.push(c);
    else if (needed.has(c.id)) toFix.push(c);
    else off.push(c);
  }
  // prima gli errori, poi gli avvisi, poi ciò che manca
  const rank = { red: 0, yellow: 1, green: 2, grey: 3 } as const;
  toFix.sort((a, b) => rank[a.light] - rank[b.light]);
  return { toFix, ok, off };
}

/** Dove si sistema un servizio: la pagina Collega Claude, il proprio account su claude.ai, o solo un nuovo controllo. */
export function fixPlace(
  c: Pick<ConnectorView, 'id' | 'ownership' | 'light'>,
): 'collega' | 'claude-ai' | null {
  if (c.id === 'claude' || c.id === 'google-drive') return 'collega';
  // un servizio solo lento (giallo) si ricontrolla: non va ricollegato
  return c.ownership === 'personal' && c.light !== 'yellow' ? 'claude-ai' : null;
}
