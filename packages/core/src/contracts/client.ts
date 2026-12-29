import { z } from 'zod';
import { Eur, Id, IsoDateTime, JsonObject, Slug } from './common.ts';

export const ClientStatus = z.enum(['onboarding', 'active', 'paused', 'archived']);
export type ClientStatus = z.infer<typeof ClientStatus>;

/** Scheda cliente. */
export const Client = z.object({
  id: Id,
  workspaceId: Id,
  slug: Slug,
  name: z.string().min(1),
  status: ClientStatus,
  logoUrl: z.url().nullable(),
  website: z.url().nullable(),
  description: z.string().nullable(),
  brandVoice: z.string().nullable(),
  services: z.array(z.string()).default([]),
  /** Listino: struttura libera (voci, prezzi, condizioni). */
  priceList: JsonObject.nullable(),
  competitors: z.array(z.object({ name: z.string(), website: z.url().optional() })).default([]),
  /**
   * Sotto-tetto mensile facoltativo per questo cliente (null = nessuno: vale solo il tetto del workspace,
   * che resta il vincolo). 0 = ogni spesa per questo cliente chiede conferma.
   */
  monthlySpendCapEur: Eur.nullable().default(null),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Client = z.infer<typeof Client>;

/** Account esterno agganciato al cliente (Location GHL, ad account Meta, pagina, IG, voce ElevenLabs…). */
export const ClientAccount = z.object({
  id: Id,
  workspaceId: Id,
  clientId: Id,
  /** Id del connettore, es. "ghl", "meta-ads". */
  service: z.string().min(1),
  /** Tipo di risorsa: "location", "ad_account", "page", "instagram", "voice"… */
  kind: z.string().min(1),
  externalId: z.string().min(1),
  label: z.string().nullable(),
  createdAt: IsoDateTime,
});
export type ClientAccount = z.infer<typeof ClientAccount>;

/** Classificazione del cliente in un settore. Sotto l'80% di confidenza va in Approvazioni. */
export const ClientSector = z.object({
  workspaceId: Id,
  clientId: Id,
  sectorId: Id,
  confidence: z.number().min(0).max(1),
  source: z.enum(['agent', 'person']),
  confirmed: z.boolean(),
  isPrimary: z.boolean(),
  createdAt: IsoDateTime,
});
export type ClientSector = z.infer<typeof ClientSector>;

/** Soglia sotto cui la classificazione proposta da Alfred passa da Approvazioni. */
export const CLASSIFICATION_AUTO_APPLY_THRESHOLD = 0.8;

/** Toggle on/off di un agente per un cliente (tabella `client_agents`). Solo Capo e Manager lo cambiano. */
export const ClientAgentToggle = z.object({
  workspaceId: Id,
  clientId: Id,
  agentSlug: Slug,
  enabled: z.boolean(),
  updatedBy: Id.nullable(),
  updatedAt: IsoDateTime,
});
export type ClientAgentToggle = z.infer<typeof ClientAgentToggle>;

/** Override di una singola automazione per un cliente (tabella `client_automations`). */
export const ClientAutomationOverride = z.object({
  workspaceId: Id,
  clientId: Id,
  agentSlug: Slug,
  automationId: z.string().min(1),
  enabled: z.boolean(),
  options: JsonObject.default({}),
  updatedBy: Id.nullable(),
  updatedAt: IsoDateTime,
});
export type ClientAutomationOverride = z.infer<typeof ClientAutomationOverride>;

/** Agenti accesi di default su un cliente nuovo: con Sole ogni cliente ha il suo piano editoriale (decisione 585). */
export const DEFAULT_ENABLED_AGENTS = ['charles-xavier', 'victor-stone', 'alfred', 'wanda-maximoff'] as const;

// ---------------------------------------------------------------------------
// Creare un cliente dall'app (contratti 1.8, docs/PRODUZIONE.md §3, RPC `create_client`)
// ---------------------------------------------------------------------------

/**
 * Account che si agganciano alla creazione (stesso elenco di `private.client_account_valid` nella migrazione
 * `20261220000300`). Per la cartella Dropbox l'id è il percorso minuscolo (`path_lower` di Dropbox): è il perimetro
 * entro cui gli agenti leggono (docs/IMPORT-E-CONNETTORI.md §1).
 */
export const CLIENT_ACCOUNT_KINDS = [
  { service: 'ghl', kind: 'location', label: 'Location GoHighLevel' },
  /** Account collegati al pianificatore social di quella Location (decisione 562): da qui escono i post approvati. */
  { service: 'ghl', kind: 'facebook', label: 'Pagina Facebook nel pianificatore GoHighLevel' },
  { service: 'ghl', kind: 'instagram', label: 'Account Instagram nel pianificatore GoHighLevel' },
  /** A nome di chi si programmano i post: può essere lo stesso per più clienti. */
  { service: 'ghl', kind: 'user', label: 'Utente GoHighLevel che programma i post' },
  { service: 'meta-ads', kind: 'ad_account', label: 'Ad account Meta' },
  { service: 'meta-ads', kind: 'page', label: 'Pagina Facebook' },
  { service: 'meta-ads', kind: 'instagram', label: 'Account Instagram' },
  { service: 'dropbox', kind: 'folder', label: 'Cartella Dropbox' },
  /** Dominio di un sito del cliente in cui il browser degli agenti può navigare (docs/BROWSER.md). */
  { service: 'web', kind: 'domain', label: 'Dominio web del cliente' },
] as const;

/** Percorso Dropbox di una cartella cliente: assoluto, minuscolo, senza `.`/`..`, `//` o `/` finale. */
export const DropboxFolderPath = z
  .string()
  .min(2)
  .max(500)
  .regex(/^\/[^\p{Cc}]+$/u, 'percorso assoluto, es. /clienti/palestra demo')
  .refine((p) => p === p.toLowerCase(), 'in minuscolo (path_lower di Dropbox)')
  .refine(
    (p) => !/(^|\/)\.\.?(\/|$)/.test(p) && !p.includes('//') && !p.endsWith('/'),
    'percorso non valido',
  );

/** Normalizza un percorso Dropbox scritto da una persona (spazi ai lati, barre, maiuscole) per il confronto. */
export function normalizeDropboxPath(input: string): string {
  const p = `/${input.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')}`
    .normalize('NFC')
    .toLowerCase();
  return p.replace(/\/{2,}/g, '/');
}

/** `true` se `path` è la cartella `root` o sta dentro di essa (percorsi già normalizzati). */
export function isInsideDropboxFolder(root: string, path: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

export const NewClientAccount = z
  .object({
    service: z.string().min(1),
    kind: z.string().min(1),
    externalId: z.string().min(1).max(500),
    label: z.string().max(120).nullable().optional(),
  })
  .superRefine((a, ctx) => {
    const ok = CLIENT_ACCOUNT_KINDS.some((k) => k.service === a.service && k.kind === a.kind);
    if (!ok) {
      ctx.addIssue({ code: 'custom', message: `account non ammesso: ${a.service}/${a.kind}` });
      return;
    }
    const valid =
      a.service === 'dropbox'
        ? DropboxFolderPath.safeParse(a.externalId).success
        : a.service === 'web'
          ? /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(a.externalId) &&
            a.externalId.length <= 253
          : /^[A-Za-z0-9_-]{1,100}$/.test(a.externalId);
    if (!valid) ctx.addIssue({ code: 'custom', message: `id non valido per ${a.service}/${a.kind}` });
  });
export type NewClientAccount = z.infer<typeof NewClientAccount>;

/** Campi del modulo "Nuovo cliente". Solo `name` è obbligatorio; lo slug, se manca, lo ricava il DB dal nome. */
export const NewClientInput = z.object({
  workspaceId: Id,
  name: z.string().trim().min(1).max(120),
  slug: Slug.max(60).nullable().optional(),
  sectorId: Id.nullable().optional(),
  /** Note libere sul cliente (diventano `description`). */
  notes: z.string().max(4000).nullable().optional(),
  website: z
    .url()
    .max(500)
    .refine((u) => /^https?:\/\//.test(u), 'deve iniziare con https://')
    .nullable()
    .optional(),
  accounts: z.array(NewClientAccount).max(10).default([]),
  /** Link della cartella Drive del cliente (le sottocartelle le crea poi un computer con Drive). */
  driveFolderUrl: z.string().max(500).nullable().optional(),
  /** Solo il Capo assegna altre persone; il Manager che crea è assegnato da sé. */
  assigneeUserIds: z.array(Id).max(50).nullable().optional(),
});
export type NewClientInput = z.input<typeof NewClientInput>;
