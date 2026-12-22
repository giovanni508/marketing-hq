/**
 * Le chiamate che partono con l'ok (`mcp` della bozza), raccontate a chi approva: cosa fanno e con quale contenuto. Il
 * JSON com'è scritto resta sotto, chiuso.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Le operazioni che i manifest degli agenti ammettono, dette per una persona. */
const WHAT: Readonly<Record<string, string>> = {
  'send-a-new-message': 'Manda un messaggio',
  'create-email-template': 'Crea un modello di email',
  'update-email-template': 'Aggiorna un modello di email',
  'create-workflow': 'Crea un’automazione in bozza',
  'update-workflow-definition': 'Aggiorna un’automazione in bozza',
  'update-workflow-status': 'Cambia lo stato di un’automazione',
  'create-pipeline': 'Crea una pipeline',
  'update-pipeline': 'Aggiorna una pipeline',
  'create-tag': 'Crea un tag',
  'locations.create-custom-field': 'Crea un campo nella scheda dei contatti',
  'locations.update-custom-field': 'Aggiorna un campo nella scheda dei contatti',
  'create-custom-value': 'Crea un valore personalizzato',
  'update-custom-value': 'Aggiorna un valore personalizzato',
  'create-calendar': 'Crea un calendario',
  'update-calendar': 'Aggiorna un calendario',
  'update-opportunity': 'Aggiorna un’opportunità',
  ads_create_campaign: 'Crea una campagna in pausa',
  ads_update_entity: 'Modifica un annuncio, un gruppo o una campagna',
};

/** Impostazioni per il servizio: non dicono niente a chi approva. */
const SETTINGS =
  /^(editorType|position|special_ad_categories|buying_type|is_adset_budget_sharing_enabled)$|(^id$|Id$|_id$)/;

export interface CallView {
  what: string;
  /** Il contenuto della chiamata, senza codici e impostazioni. */
  content: Obj;
}

export function callsOf(mcp: unknown): { service: string | null; calls: CallView[] } {
  const list = (Array.isArray(mcp) ? mcp : [mcp]).filter(isObj);
  const nameOf = (c: Obj) => String(c.operationId ?? c.tool ?? '');
  const first = list[0];
  return {
    service: !first
      ? null
      : typeof first.operationId === 'string'
        ? 'GoHighLevel'
        : typeof first.tool === 'string' || typeof first.card === 'string'
          ? 'Meta Ads'
          : null,
    calls: list.map((c) => {
      const params = isObj(c.params) ? c.params : {};
      const body = isObj(c.args) ? c.args : isObj(params.body) ? params.body : {};
      return {
        what: WHAT[nameOf(c)] ?? (nameOf(c) || 'Una richiesta al servizio'),
        content: Object.fromEntries(Object.entries(body).filter(([k]) => !SETTINGS.test(k))),
      };
    }),
  };
}
