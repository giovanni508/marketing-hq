import { z } from 'zod';
import { type Id, JsonObject } from '../contracts/common.ts';

/**
 * Profilo del cliente scrivibile dall'app (decisione 532): tono di voce, servizi, listino, concorrenti e offerte in
 * corso. Sta fuori dai contratti: le offerte sono una colonna nuova (`clients.offers`) che `Client` non porta.
 */

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'data nel formato AAAA-MM-GG')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
  }, 'data inesistente');

export const ClientOffer = z.object({
  title: z.string().trim().min(1).max(160),
  /** Condizioni, per chi vale, limiti di posti. */
  details: z.string().trim().max(1000).nullable().default(null),
  /** Prezzo come si scrive al pubblico, es. "69 € invece di 79 €". */
  price: z.string().trim().max(100).nullable().default(null),
  /** Ultimo giorno di validità; null = senza scadenza. */
  endsOn: day.nullable().default(null),
});
export type ClientOffer = z.infer<typeof ClientOffer>;

const competitor = z.object({
  name: z.string().trim().min(1).max(120),
  website: z
    .url()
    .max(500)
    .refine((u) => /^https?:\/\//.test(u), 'il sito deve iniziare con https://')
    .optional(),
});

/** Ciò che cambia: i campi assenti restano come sono; `null` o `[]` svuotano. */
export const ClientProfilePatch = z
  .object({
    brandVoice: z.string().trim().max(4000).nullable(),
    services: z.array(z.string().trim().min(1).max(200)).max(40),
    priceList: JsonObject.refine(
      (v) => JSON.stringify(v).length <= 8000,
      'listino troppo lungo (massimo 8000 caratteri)',
    ).nullable(),
    competitors: z.array(competitor).max(15),
    offers: z.array(ClientOffer).max(10),
  })
  .partial()
  .strict();
export type ClientProfilePatch = z.input<typeof ClientProfilePatch>;

export interface ClientProfileView {
  clientId: Id;
  brandVoice: string | null;
  services: string[];
  priceList: z.infer<typeof JsonObject> | null;
  competitors: Array<{ name: string; website?: string }>;
  offers: ClientOffer[];
  /** Chi guarda può modificarlo (Capo, o Manager assegnato). */
  canEdit: boolean;
}

/** Le offerte ancora valide nel giorno indicato (`AAAA-MM-GG`). */
export function currentOffers(offers: readonly ClientOffer[], today: string): ClientOffer[] {
  return offers.filter((o) => !o.endsOn || o.endsOn >= today);
}

/**
 * Accesso alle offerte per il Runner. Gli store di HQ lo offrono come proprietà in più di `HqStore` (i contratti non
 * lo conoscono): chi non l'ha lavora senza offerte.
 */
export interface ClientOffersReader {
  offers(clientId: Id): Promise<ClientOffer[]>;
}
export type WithClientOffers = { clientOffers?: ClientOffersReader };
