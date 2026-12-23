import { z } from 'zod';
import { Id, IsoDateTime } from './common.ts';

/**
 * Rilevamento degli account GHL e Meta di un cliente (contratti 1.10, migrazione 20261220002400, decisioni 390-397).
 * Lo fa il computer di chi lo chiede, con Claude Code e i suoi connettori, in sola lettura; il risultato sta in una
 * tabella che leggono solo chi l'ha chiesto e il Capo. Tutto ciò che arriva dai connettori è un dato: nel risultato
 * restano soltanto nome, ID e indirizzo degli account, mai token né altri dati.
 */

/** I due servizi cercati: Location di GoHighLevel (`ghl`) e account pubblicitari Meta (`meta`). */
export const DISCOVERY_SERVICES = ['ghl', 'meta'] as const;
export const DiscoveryService = z.enum(DISCOVERY_SERVICES);
export type DiscoveryService = z.infer<typeof DiscoveryService>;

/** Come un servizio di rilevamento si aggancia al cliente (`client_accounts`). */
export const DISCOVERY_ACCOUNT_KIND: Record<DiscoveryService, { service: string; kind: string }> = {
  ghl: { service: 'ghl', kind: 'location' },
  meta: { service: 'meta-ads', kind: 'ad_account' },
};

/**
 * Cosa cerca una richiesta (decisione 563): `account` la Location e l'ad account, per somiglianza; `social` gli account
 * del pianificatore e l'utente, dentro la Location già agganciata.
 */
export const DiscoveryKind = z.enum(['account', 'social']);
export type DiscoveryKind = z.infer<typeof DiscoveryKind>;

/** Fasi per l'indicatore di caricamento. `annullato` è la richiesta ritirata dalla persona. */
export const DiscoveryPhase = z.enum([
  'in_coda',
  'cerco_ghl',
  'cerco_meta',
  'cerco_social',
  'fatto',
  'errore',
  'annullato',
]);
export type DiscoveryPhase = z.infer<typeof DiscoveryPhase>;

export const isDiscoveryActive = (p: DiscoveryPhase): boolean =>
  p === 'in_coda' || p === 'cerco_ghl' || p === 'cerco_meta' || p === 'cerco_social';

/** Esito della ricerca su un servizio. */
export const DiscoveryServiceStatus = z.enum(['ok', 'not_connected', 'needs_auth', 'error']);
export type DiscoveryServiceStatus = z.infer<typeof DiscoveryServiceStatus>;

const NoControl = /^[^\p{Cc}]*$/u;

/** Ciò che si sa del cliente per riconoscerne gli account: testo breve, niente caratteri di controllo. */
export const DiscoveryHints = z.object({
  name: z.string().trim().min(1).max(120).regex(NoControl, 'caratteri non ammessi'),
  website: z
    .string()
    .trim()
    .max(300)
    .regex(/^https?:\/\/[^\s<>"]+$/, 'indirizzo non valido')
    .nullish(),
  keywords: z.array(z.string().trim().min(1).max(40).regex(NoControl)).max(5).default([]),
});
export type DiscoveryHints = z.infer<typeof DiscoveryHints>;
export type DiscoveryHintsInput = z.input<typeof DiscoveryHints>;

/** ID esterno: lo stesso formato accettato dal DB per Location GHL e account Meta (`client_account_valid`). */
export const DiscoveryExternalId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);

export const DiscoveryCandidate = z.object({
  externalId: DiscoveryExternalId,
  name: z.string().trim().min(1).max(200),
  url: z
    .string()
    .max(300)
    .regex(/^https?:\/\/[^\s<>"@]+$/)
    .nullish(),
  /** Somiglianza con il cliente, da 0 a 1 (ricalcolata dal codice, non solo dal modello). */
  score: z.number().min(0).max(1),
  reason: z.string().trim().max(300),
});
export type DiscoveryCandidate = z.infer<typeof DiscoveryCandidate>;

export const DISCOVERY_MAX_CANDIDATES = 5;

export const DiscoveryServiceResult = z.object({
  status: DiscoveryServiceStatus,
  /** Frase leggibile per la persona (cosa è successo, cosa fare). */
  message: z.string().max(400),
  candidates: z.array(DiscoveryCandidate).max(DISCOVERY_MAX_CANDIDATES),
});
export type DiscoveryServiceResult = z.infer<typeof DiscoveryServiceResult>;

/**
 * Cosa serve per programmare un post con GoHighLevel (decisioni 562 e 563): dove esce e a nome di chi. Sono i tipi `ghl/…`
 * di `CLIENT_ACCOUNT_KINDS`.
 */
export const SOCIAL_ACCOUNT_KINDS = ['facebook', 'instagram', 'user'] as const;
export const SocialAccountKind = z.enum(SOCIAL_ACCOUNT_KINDS);
export type SocialAccountKind = z.infer<typeof SocialAccountKind>;

/** Un account agganciato è uno di quelli del pianificatore social. */
export const isSocialAccount = (a: { service: string; kind: string }): boolean =>
  a.service === 'ghl' && (SOCIAL_ACCOUNT_KINDS as readonly string[]).includes(a.kind);

export const SocialCandidate = z.object({
  externalId: DiscoveryExternalId,
  name: z.string().trim().min(1).max(200),
  /** Il ruolo di un utente, o perché l'account non si può usare. */
  note: z.string().max(200).nullable(),
  /** False: l'accesso è scaduto e va ridato in GoHighLevel. */
  usable: z.boolean(),
});
export type SocialCandidate = z.infer<typeof SocialCandidate>;

export const SOCIAL_MAX_CANDIDATES = 20;

export const SocialKindResult = z.object({
  status: DiscoveryServiceStatus,
  /** Cosa è successo e cosa fare, per la persona. */
  message: z.string().max(400),
  candidates: z.array(SocialCandidate).max(SOCIAL_MAX_CANDIDATES),
  /** L'account agganciato alla fine della ricerca; null se deve scegliere la persona o non c'è. */
  linkedId: DiscoveryExternalId.nullable(),
});
export type SocialKindResult = z.infer<typeof SocialKindResult>;

export const SocialDiscovery = z.object({
  facebook: SocialKindResult,
  instagram: SocialKindResult,
  user: SocialKindResult,
});
export type SocialDiscovery = z.infer<typeof SocialDiscovery>;

/** Una richiesta di rilevamento (tabella `account_discoveries`). */
export const AccountDiscovery = z.object({
  id: Id,
  workspaceId: Id,
  /** Null = cliente ancora da creare (modulo "Nuovo cliente"). */
  clientId: Id.nullable(),
  requestedBy: Id,
  kind: DiscoveryKind.default('account'),
  hints: DiscoveryHints,
  phase: DiscoveryPhase,
  ghl: DiscoveryServiceResult.nullable(),
  meta: DiscoveryServiceResult.nullable(),
  /** Solo `social`: la Location del cliente al momento della richiesta. */
  locationId: DiscoveryExternalId.nullable().default(null),
  social: SocialDiscovery.nullable().default(null),
  error: z.string().max(400).nullable(),
  jobId: Id.nullable(),
  cancelRequestedAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  finishedAt: IsoDateTime.nullable(),
});
export type AccountDiscovery = z.infer<typeof AccountDiscovery>;

/** Aggiornamento scritto dal computer di chi ha chiesto (RPC `report_account_discovery`). */
export const AccountDiscoveryReport = z.object({
  phase: DiscoveryPhase,
  ghl: DiscoveryServiceResult.nullish(),
  meta: DiscoveryServiceResult.nullish(),
  social: SocialDiscovery.nullish(),
  error: z.string().max(400).nullish(),
});
export type AccountDiscoveryReport = z.infer<typeof AccountDiscoveryReport>;

/** Dopo quanti secondi in coda si suggerisce di controllare che il computer sia acceso. */
export const DISCOVERY_QUEUE_HINT_SECONDS = 20;
/** Tempo indicativo mostrato alla persona. */
export const DISCOVERY_ETA_TEXT = 'circa un minuto';
