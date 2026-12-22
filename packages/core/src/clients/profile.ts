import { z } from 'zod';
import { type Id, JsonObject } from '../contracts/common.ts';

/**
 * Profilo del cliente scrivibile dall'app (decisione 532): tono di voce, servizi, listino, concorrenti e offerte in
 * corso. Sta fuori dai contratti: le offerte sono una colonna nuova (`clients.offers`) che `Client` non porta.
 */

/**
 * Tetti in caratteri di ogni voce. Il profilo entra intero in ogni prompt: valgono quando si scrive (schema qui sotto) e
 * di nuovo quando si legge (`renderContext`), perché una riga può arrivare nel database anche da un'altra strada.
 */
export const CLIENT_PROFILE_LIMITS = {
  brandVoice: 4000,
  services: 4000,
  priceList: 8000,
  competitors: 3000,
  offers: 6000,
} as const;
const L = CLIENT_PROFILE_LIMITS;

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'data nel formato AAAA-MM-GG')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
  }, 'data inesistente');

export const ClientOffer = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'ogni offerta ha bisogno di un titolo')
    .max(160, 'titolo dell’offerta troppo lungo (massimo 160 caratteri)'),
  /** Condizioni, per chi vale, limiti di posti. */
  details: z
    .string()
    .trim()
    .max(1000, 'dettagli dell’offerta troppo lunghi (massimo 1000 caratteri)')
    .nullable()
    .default(null),
  /** Prezzo come si scrive al pubblico, es. "69 € invece di 79 €". */
  price: z
    .string()
    .trim()
    .max(100, 'prezzo dell’offerta troppo lungo (massimo 100 caratteri)')
    .nullable()
    .default(null),
  /** Ultimo giorno di validità; null = senza scadenza. */
  endsOn: day.nullable().default(null),
});
export type ClientOffer = z.infer<typeof ClientOffer>;

const competitor = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'ogni concorrente ha bisogno di un nome')
    .max(120, 'nome del concorrente troppo lungo (massimo 120 caratteri)'),
  website: z
    .url('il sito deve iniziare con https://')
    .max(500, 'indirizzo del sito troppo lungo (massimo 500 caratteri)')
    .refine((u) => /^https?:\/\//.test(u), 'il sito deve iniziare con https://')
    .optional(),
});

/** Somma dei testi di un elenco: con tante voci piene il profilo da solo riempirebbe il prompt. */
const within = (texts: Array<string | null | undefined>, max: number): boolean =>
  texts.reduce((n, t) => n + (t?.length ?? 0) + 3, 0) <= max;

/** Ciò che cambia: i campi assenti restano come sono; `null` o `[]` svuotano. */
export const ClientProfilePatch = z
  .object({
    brandVoice: z
      .string()
      .trim()
      .max(L.brandVoice, `tono di voce troppo lungo (massimo ${L.brandVoice} caratteri)`)
      .nullable(),
    services: z
      .array(
        z
          .string()
          .trim()
          .min(1, 'un servizio è vuoto: scrivilo o toglilo')
          .max(200, 'nome del servizio troppo lungo (massimo 200 caratteri)'),
      )
      .max(40, 'troppi servizi (massimo 40)')
      .refine(
        (v) => within(v, L.services),
        `servizi troppo lunghi (massimo ${L.services} caratteri in tutto)`,
      ),
    priceList: JsonObject.refine(
      (v) => JSON.stringify(v).length <= L.priceList,
      `listino troppo lungo (massimo ${L.priceList} caratteri)`,
    ).nullable(),
    competitors: z
      .array(competitor)
      .max(15, 'troppi concorrenti (massimo 15)')
      .refine(
        (v) =>
          within(
            v.flatMap((c) => [c.name, c.website]),
            L.competitors,
          ),
        `concorrenti troppo lunghi (massimo ${L.competitors} caratteri in tutto)`,
      ),
    offers: z
      .array(ClientOffer)
      .max(10, 'troppe offerte (massimo 10)')
      .refine(
        (v) =>
          within(
            v.flatMap((o) => [o.title, o.price, o.details]),
            L.offers,
          ),
        `offerte troppo lunghe (massimo ${L.offers} caratteri in tutto)`,
      ),
  })
  .partial()
  .strict();
export type ClientProfilePatch = z.input<typeof ClientProfilePatch>;
/** Le stesse voci dopo il controllo: testi ripuliti, offerte con tutti i campi. */
export type ClientProfileFields = z.output<typeof ClientProfilePatch>;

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
