import type { ClientDetailsPatch } from '../clients/details.ts';
import { CLIENT_PROFILE_LIMITS, type ClientProfilePatch } from '../clients/profile.ts';
import {
  type ClientResearchReview,
  type GhlWork,
  isResearchMemory,
  RESEARCH_MEMORY_QUERY,
  RESEARCH_MEMORY_TAG,
  type ResearchField,
  type ResearchFinding,
} from '../contracts/client-research.ts';
import type { Id } from '../contracts/common.ts';
import type { MemoryEntry } from '../contracts/memory.ts';
import type { MemoryRepository } from '../contracts/ports.ts';
import { publicUrl } from '../runner/web-research.ts';
import { GHL_WORK_LABEL, ghlSectionText } from './ghl.ts';

/** Cosa diventa ciò che la persona ha confermato (decisione 582): scheda, profilo e memoria del cliente. */

export const RESEARCH_FIELD_LABEL: Record<ResearchField, string> = {
  website: 'Sito',
  description: 'Cosa fa',
  service: 'Servizi',
  address: 'Indirizzo',
  hours: 'Orari',
  phone: 'Telefono',
  email: 'Email',
  vat: 'Partita IVA',
  facebook: 'Facebook',
  instagram: 'Instagram',
  social: 'Altri social',
  rating: 'Recensioni',
  competitor: 'Concorrenti',
};

export interface ResearchOutcome {
  details: ClientDetailsPatch;
  profile: ClientProfilePatch;
  memory: { title: string; body: string } | null;
  /** Quante voci sono state accettate davvero. */
  accepted: number;
}

const norm = (s: string): string => s.trim().toLowerCase();

/** Le voci nuove che ci stanno, nel numero e nei caratteri del profilo: quelle già in scheda non si toccano. */
function fitting<T>(
  have: readonly T[],
  extra: readonly T[],
  max: number,
  chars: number,
  text: (x: T) => string,
): T[] {
  const out = [...have];
  let used = have.reduce((n, x) => n + text(x).length + 6, 0);
  for (const x of extra) {
    used += text(x).length + 6;
    if (out.length >= max || used > chars) break;
    out.push(x);
  }
  return out;
}

/** Le voci accettate, con il testo corretto. Un id che non c'è si ignora. */
export function acceptedFindings(
  findings: readonly ResearchFinding[],
  review: Pick<ClientResearchReview, 'accepted'>,
): Array<ResearchFinding & { edited: boolean }> {
  const by = new Map(review.accepted.map((a) => [a.id, a.value?.trim()]));
  return findings.flatMap((f) => {
    if (!by.has(f.id)) return [];
    const value = by.get(f.id) || f.value;
    return [{ ...f, value, edited: value !== f.value }];
  });
}

export function applyResearch(
  client: {
    name: string;
    website: string | null;
    description: string | null;
    services: readonly string[];
    competitors: ReadonlyArray<{ name: string; website?: string | undefined }>;
  },
  findings: readonly ResearchFinding[],
  review: Pick<ClientResearchReview, 'accepted'>,
  /** Il giorno della conferma, `AAAA-MM-GG`. */
  today: string,
): ResearchOutcome {
  const ok = acceptedFindings(findings, review);
  const of = (field: ResearchField) => ok.filter((f) => f.field === field);
  const details: ClientDetailsPatch = {};
  const profile: ClientProfilePatch = {};
  const site = of('website')[0];
  if (site) {
    const raw = /^https?:\/\//i.test(site.value) ? site.value : `https://${site.value}`;
    const url = publicUrl(raw);
    if (!url) throw new Error('il sito deve iniziare con https://');
    if (url !== client.website) details.website = url;
  }
  const what = of('description')[0];
  // le note scritte da una persona non si toccano: quello che dice il web va in memoria
  const toNotes = !!what && !client.description?.trim();
  if (what && toNotes) details.notes = what.value;

  const services = of('service').map((f) => f.value.slice(0, 200));
  const have = new Set(client.services.map(norm));
  const newServices = services.filter((s) => !have.has(norm(s)));
  if (newServices.length > 0)
    profile.services = fitting(client.services, newServices, 40, CLIENT_PROFILE_LIMITS.services, (s) => s);

  const rivals = of('competitor').filter(
    (f) => !client.competitors.some((c) => norm(c.name) === norm(f.value)),
  );
  if (rivals.length > 0)
    profile.competitors = fitting(
      client.competitors.map((c) => ({ name: c.name, ...(c.website ? { website: c.website } : {}) })),
      rivals.map((f) => ({ name: f.value.slice(0, 120), ...(f.url && !f.edited ? { website: f.url } : {}) })),
      15,
      CLIENT_PROFILE_LIMITS.competitors,
      (c) => `${c.name}${c.website ?? ''}`,
    );

  // il resto non ha un campo nella scheda: è un fatto, con la sua pagina
  const facts = ok.filter(
    (f) => !['website', 'service', 'competitor'].includes(f.field) && !(f.field === 'description' && toNotes),
  );
  const memory =
    facts.length > 0
      ? {
          title: `Dati pubblici di ${client.name}`.slice(0, 200),
          body: [
            ...facts.map(
              (f) =>
                `- ${RESEARCH_FIELD_LABEL[f.field]}: ${f.value} (${f.edited ? 'corretto da una persona' : `fonte: ${f.source}`})`,
            ),
            '',
            `Recapiti e dati dell'azienda trovati sul web, confermati il ${today}.`,
          ].join('\n'),
        }
      : null;
  return { details, profile, memory, accepted: ok.length };
}

/** Il lavoro già fatto, come lo leggono gli agenti: cosa c'è, con i nomi, per non rifarlo. */
export function ghlWorkMemory(clientName: string, w: GhlWork): { title: string; body: string } {
  const people = [
    w.contacts !== null ? `${w.contacts} contatti` : null,
    w.openDeals !== null ? `${w.openDeals} trattative aperte` : null,
    w.wonDeals !== null ? `${w.wonDeals} vinte` : null,
  ].filter((x) => x !== null);
  const lines = w.sections.map((s) => {
    const more = s.count - s.names.length;
    const names = s.names.length ? `: ${s.names.join('; ')}${more > 0 ? `; e altri ${more}` : ''}` : '';
    return `- ${s.count === 0 ? `${GHL_WORK_LABEL[s.kind][1]}: nessuno` : `${ghlSectionText(s)}${names}`}`;
  });
  return {
    title: `Cosa c'è già in GoHighLevel per ${clientName}`.slice(0, 200),
    body: [
      ...lines,
      ...(people.length > 0 ? [`- Persone e trattative: ${people.join(', ')}`] : []),
      '',
      `Letto dall'account il ${w.readAt.slice(0, 10)}. Prima di creare qualcosa di nuovo controlla se c'è già qui.`,
    ]
      .join('\n')
      .slice(0, 6000),
  };
}

/** Scrive la voce nella memoria del cliente e archivia quella della ricerca di prima. */
export async function saveResearchMemory(
  memory: Pick<MemoryRepository, 'search' | 'write' | 'archive'>,
  kind: keyof typeof RESEARCH_MEMORY_TAG,
  to: { workspaceId: Id; clientId: Id; author: MemoryEntry['author'] },
  entry: { title: string; body: string },
): Promise<MemoryEntry> {
  const tag = RESEARCH_MEMORY_TAG[kind];
  const old = (
    await memory.search({
      workspaceId: to.workspaceId,
      clientId: to.clientId,
      scopes: ['client'],
      text: RESEARCH_MEMORY_QUERY,
      includeArchived: false,
      limit: 100,
    })
  ).filter((m) => isResearchMemory(m) && m.tags.includes(tag));
  const saved = await memory.write({
    workspaceId: to.workspaceId,
    scope: 'client',
    clientId: to.clientId,
    sectorId: null,
    agentSlug: null,
    ...entry,
    author: to.author,
    runId: null,
    confidence: 0.9,
    expiresAt: null,
    tags: [tag],
  });
  for (const m of old) await memory.archive(m.id);
  return saved;
}
