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

/** Agenti accesi di default su un cliente nuovo. */
export const DEFAULT_ENABLED_AGENTS = ['charles-xavier', 'victor-stone', 'alfred'] as const;
