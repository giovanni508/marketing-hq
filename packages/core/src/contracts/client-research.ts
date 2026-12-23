import { z } from 'zod';
import { DiscoveryExternalId, DiscoveryServiceResult, DiscoveryServiceStatus } from './account-discovery.ts';
import { Id, IsoDateTime } from './common.ts';

/**
 * Ricerca attiva di un cliente (contratti 1.16, migrazioni 20261220004200 e 004300, decisione 582): il computer di chi la
 * chiede cerca sul web i dati pubblici dell'azienda e legge in GoHighLevel il lavoro già fatto, in sola lettura. Ciò che
 * arriva dal web resta una proposta finché una persona non dice che è giusto. Una riga per cliente.
 */

/** `tutto`: web e GoHighLevel. `ghl`: solo il lavoro fatto (dopo aver collegato la Location, o per rileggerlo). */
export const ResearchScope = z.enum(['tutto', 'ghl']);
export type ResearchScope = z.infer<typeof ResearchScope>;

export const ResearchPhase = z.enum(['in_coda', 'leggo_ghl', 'cerco_web', 'fatto', 'errore', 'annullato']);
export type ResearchPhase = z.infer<typeof ResearchPhase>;

export const isResearchActive = (p: ResearchPhase): boolean =>
  p === 'in_coda' || p === 'leggo_ghl' || p === 'cerco_web';

/** Un indizio scritto dalla persona: la città, la ragione sociale, il sito di quello giusto. */
export const RESEARCH_HINT_MAX = 200;

/** Cosa si cerca, nell'ordine in cui si mostra. */
export const RESEARCH_FIELDS = [
  'website',
  'description',
  'service',
  'address',
  'hours',
  'phone',
  'email',
  'vat',
  'facebook',
  'instagram',
  'social',
  'rating',
  'competitor',
] as const;
export const ResearchField = z.enum(RESEARCH_FIELDS);
export type ResearchField = z.infer<typeof ResearchField>;

/** Voci che possono essere più di una, con il loro massimo. Le altre sono una sola. */
export const RESEARCH_MANY: Partial<Record<ResearchField, number>> = {
  service: 15,
  social: 4,
  competitor: 5,
};

export const ResearchConfidence = z.enum(['alta', 'media', 'bassa']);
export type ResearchConfidence = z.infer<typeof ResearchConfidence>;

const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}]*$/u);
const WebUrl = z
  .string()
  .max(500)
  .regex(/^https?:\/\/[^\s<>"@]+$/);

export const RESEARCH_VALUE_MAX = 800;

export const ResearchFinding = z.object({
  /** `campo` oppure `campo-n` per le voci multiple. */
  id: z.string().regex(/^[a-z]+(?:-\d{1,2})?$/),
  field: ResearchField,
  value: line(RESEARCH_VALUE_MAX),
  /** Il sito di un concorrente. */
  url: WebUrl.nullable().default(null),
  /** La pagina dove si legge. */
  source: WebUrl,
  confidence: ResearchConfidence,
});
export type ResearchFinding = z.infer<typeof ResearchFinding>;

/** Aziende diverse con lo stesso nome: sceglie la persona. */
export const ResearchCompany = z.object({
  name: line(120),
  place: line(120).nullable(),
  website: WebUrl.nullable(),
});
export type ResearchCompany = z.infer<typeof ResearchCompany>;

export const ResearchWeb = z.object({
  /** `ambiguous`: più aziende possibili (`companies`). `not_found`: sul web non c'è niente di sicuro. */
  status: z.enum(['ok', 'ambiguous', 'not_found', 'error']),
  message: z.string().max(400),
  findings: z.array(ResearchFinding).max(40),
  companies: z.array(ResearchCompany).max(5).default([]),
});
export type ResearchWeb = z.infer<typeof ResearchWeb>;

/** Cosa si legge in GoHighLevel, nell'ordine in cui si mostra. */
export const GHL_WORK_KINDS = [
  'funnel',
  'sito',
  'workflow',
  'modulo',
  'sondaggio',
  'calendario',
  'pipeline',
  'email',
  'campo',
  'tag',
] as const;
export const GhlWorkKind = z.enum(GHL_WORK_KINDS);
export type GhlWorkKind = z.infer<typeof GhlWorkKind>;

export const GHL_WORK_NAMES_MAX = 30;

export const GhlWorkSection = z.object({
  kind: GhlWorkKind,
  count: z.number().int().nonnegative(),
  /** Quanti sono attivi (workflow pubblicati, calendari accesi). Null = non si sa. */
  active: z.number().int().nonnegative().nullable(),
  /** I nomi, al massimo `GHL_WORK_NAMES_MAX`. */
  names: z.array(line(120)).max(GHL_WORK_NAMES_MAX),
});
export type GhlWorkSection = z.infer<typeof GhlWorkSection>;

export const GhlWork = z.object({
  locationId: DiscoveryExternalId,
  locationName: line(200).nullable(),
  /** Una voce per ogni elenco letto: quelle che mancano non si sono potute leggere. */
  sections: z.array(GhlWorkSection).max(GHL_WORK_KINDS.length),
  contacts: z.number().int().nonnegative().nullable(),
  openDeals: z.number().int().nonnegative().nullable(),
  wonDeals: z.number().int().nonnegative().nullable(),
  readAt: IsoDateTime,
});
export type GhlWork = z.infer<typeof GhlWork>;

export const ResearchGhl = z.object({
  status: DiscoveryServiceStatus,
  message: z.string().max(400),
  /** Il lavoro già fatto, se il cliente ha la Location. */
  work: GhlWork.nullable(),
  /** Senza Location: quelle che gli somigliano, da confermare. */
  locations: DiscoveryServiceResult.shape.candidates.default([]),
});
export type ResearchGhl = z.infer<typeof ResearchGhl>;

/** La ricerca di un cliente (tabella `client_researches`). */
export const ClientResearch = z.object({
  clientId: Id,
  workspaceId: Id,
  /** Cambia a ogni richiesta: un computer in ritardo non scrive sopra quella nuova. */
  requestId: Id,
  requestedBy: Id,
  scope: ResearchScope,
  hint: z.string().nullable(),
  phase: ResearchPhase,
  web: ResearchWeb.nullable(),
  ghl: ResearchGhl.nullable(),
  /** Quando una persona ha detto cosa è giusto. Null = i dati del web aspettano una risposta. */
  webReviewedAt: IsoDateTime.nullable(),
  webReviewedBy: Id.nullable(),
  error: z.string().max(400).nullable(),
  jobId: Id.nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  finishedAt: IsoDateTime.nullable(),
});
export type ClientResearch = z.infer<typeof ClientResearch>;

/** I dati del web aspettano una risposta: qualcosa da confermare o un'azienda da scegliere. */
export const isResearchToReview = (
  r: Pick<ClientResearch, 'phase' | 'web' | 'webReviewedAt'> | null | undefined,
): boolean =>
  !!r &&
  !isResearchActive(r.phase) &&
  r.webReviewedAt === null &&
  !!r.web &&
  (r.web.findings.length > 0 || r.web.companies.length > 0);

/** Aggiornamento scritto dal computer di chi ha chiesto (RPC `report_client_research`). */
export const ClientResearchReport = z.object({
  phase: z.enum(['leggo_ghl', 'cerco_web', 'fatto', 'errore']),
  web: ResearchWeb.nullish(),
  ghl: ResearchGhl.nullish(),
  error: z.string().max(400).nullish(),
});
export type ClientResearchReport = z.infer<typeof ClientResearchReport>;

/** La risposta della persona: le voci giuste, con il testo corretto se l'ha cambiato. Le altre si scartano. */
export const ClientResearchReview = z.object({
  requestId: Id,
  accepted: z
    .array(z.object({ id: ResearchFinding.shape.id, value: line(RESEARCH_VALUE_MAX).optional() }))
    .max(40),
});
export type ClientResearchReview = z.infer<typeof ClientResearchReview>;

/**
 * Le voci di memoria nate dalla ricerca: una nuova lettura archivia quella di prima. Vengono da pagine web e da nomi
 * scritti in GoHighLevel: nei prompt stanno tra i dati esterni, mai tra le regole.
 */
export const RESEARCH_MEMORY_TAG = { web: 'ricerca:web', ghl: 'ricerca:ghl' } as const;
export const isResearchMemory = (m: { tags: readonly string[] }): boolean =>
  m.tags.includes(RESEARCH_MEMORY_TAG.web) || m.tags.includes(RESEARCH_MEMORY_TAG.ghl);
/** Le ritrova con la ricerca nella memoria: sono parole dei loro titoli. */
export const RESEARCH_MEMORY_QUERY = '"dati pubblici" or gohighlevel';
