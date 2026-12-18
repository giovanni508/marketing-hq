import { Lesson, MemoryEntry } from '../contracts/memory.ts';
import { DEMO_USER_IDS, PILOT_CLIENT_ID, sectorId, WORKSPACE_IDS } from '../defaults/ids.ts';
import { fid, fx, T } from './helpers.ts';
import { RUN_IDS } from './runs.ts';

const WS = WORKSPACE_IDS.salesProcess;
const memBase = {
  workspaceId: WS,
  clientId: null,
  sectorId: null,
  agentSlug: null,
  runId: null,
  expiresAt: null,
  status: 'active' as const,
};

export const memoryEntries = [
  fx(MemoryEntry, {
    ...memBase,
    id: fid('memory:team:report'),
    scope: 'team',
    title: 'Stile dei report',
    body: 'Report brevi: prima i numeri chiave, poi le azioni consigliate. Niente gergo tecnico con i clienti.',
    author: { type: 'person', userId: DEMO_USER_IDS.giovanni },
    confidence: null,
    tags: ['report', 'stile'],
    createdAt: T.yesterday,
    updatedAt: T.yesterday,
  }),
  fx(MemoryEntry, {
    ...memBase,
    id: fid('memory:sector:fitness-hook'),
    scope: 'sector',
    sectorId: sectorId(WS, 'fitness'),
    title: 'Hook con prezzo esplicito',
    body: 'Nel fitness gli hook con prezzo esplicito hanno CPL più basso (pattern aggregato, nessun dato di singoli clienti).',
    author: { type: 'agent', agentSlug: 'alfred' },
    confidence: 0.7,
    tags: ['ads', 'hook'],
    createdAt: T.yesterday,
    updatedAt: T.yesterday,
  }),
  fx(MemoryEntry, {
    ...memBase,
    id: fid('memory:client:tono'),
    scope: 'client',
    clientId: PILOT_CLIENT_ID,
    title: 'Tono approvato',
    body: 'Dai del tu, motivante, mai promesse di risultati garantiti. Nelle risposte pubbliche niente proposte commerciali.',
    author: { type: 'agent', agentSlug: 'clark-kent' },
    runId: null,
    confidence: 0.9,
    tags: ['tono', 'recensioni'],
    createdAt: T.midMorning,
    updatedAt: T.midMorning,
  }),
  fx(MemoryEntry, {
    ...memBase,
    id: fid('memory:agent:tony'),
    scope: 'agent',
    agentSlug: 'tony-stark',
    title: 'Varianti sempre su angoli diversi',
    body: 'Ogni pacchetto contiene almeno tre angoli distinti (prezzo, comunità, prova).',
    author: { type: 'agent', agentSlug: 'tony-stark' },
    runId: RUN_IDS.tonyPacchetto,
    confidence: 0.6,
    tags: ['ads'],
    createdAt: T.noon,
    updatedAt: T.noon,
  }),
];

export const lessons = [
  fx(Lesson, {
    id: fid('lesson:clark:commerciale'),
    workspaceId: WS,
    scope: 'client',
    clientId: PILOT_CLIENT_ID,
    sectorId: null,
    agentSlug: null,
    text: 'Nelle risposte pubbliche alle recensioni non proporre altri corsi o promozioni.',
    evidence: [
      {
        kind: 'feedback',
        ref: fid('feedback:clark:rifiutata'),
        summary: 'Bozza rifiutata: "Troppo commerciale"',
      },
    ],
    status: 'proposed',
    proposedBy: { type: 'agent', agentSlug: 'alfred' },
    decidedBy: null,
    decidedAt: null,
    createdAt: T.noon,
  }),
];
