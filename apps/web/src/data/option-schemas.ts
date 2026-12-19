import type { JsonObject, JsonSchemaObject } from '@hq/core/browser';

/**
 * Schemi delle opzioni degli agenti (JSON Schema). Segnaposto finché i manifest `agents/<slug>/agent.json`
 * non sono disponibili: il backend li leggerà dal registry (`AgentManifest.options`).
 */
const GENERIC: JsonSchemaObject = {
  type: 'object',
  properties: {
    lingua: { type: 'string', title: 'Lingua dei testi', enum: ['it', 'en', 'de', 'fr'], default: 'it' },
    note: {
      type: 'string',
      title: 'Istruzioni aggiuntive',
      description: 'Indicazioni valide per ogni esecuzione.',
      format: 'textarea',
    },
  },
};

export const OPTION_SCHEMAS: Record<string, { schema: JsonSchemaObject; values: JsonObject }> = {
  'tony-stark': {
    schema: {
      type: 'object',
      required: ['obiettivo'],
      properties: {
        obiettivo: {
          type: 'string',
          title: 'Obiettivo della campagna',
          description: 'Cosa deve ottenere il pacchetto annunci.',
          default: 'Promo gennaio: abbonamento trimestrale',
        },
        varianti: { type: 'integer', title: 'Varianti di annuncio', minimum: 1, maximum: 6, default: 3 },
        angoli: {
          type: 'array',
          title: 'Angoli creativi',
          items: { type: 'string', enum: ['prezzo', 'comunità', 'prova', 'trasformazione', 'urgenza'] },
          default: ['prezzo', 'comunità', 'prova'],
        },
        formato: {
          type: 'string',
          title: 'Formato creatività',
          enum: ['1080x1350', '1080x1080', '1080x1920'],
          default: '1080x1350',
        },
        genera_creativita: {
          type: 'boolean',
          title: 'Proponi la generazione delle creatività',
          description: 'Crea una bozza di spesa con il costo stimato. Nulla parte senza approvazione.',
          default: true,
        },
      },
    },
    values: {
      obiettivo: 'Promo gennaio: abbonamento trimestrale',
      varianti: 3,
      angoli: ['prezzo', 'comunità', 'prova'],
      formato: '1080x1350',
      genera_creativita: true,
    },
  },
  'clark-kent': {
    schema: {
      type: 'object',
      properties: {
        tono: { type: 'string', title: 'Tono delle risposte', default: 'caldo e professionale' },
        soglia_alert_stelle: {
          type: 'integer',
          title: 'Avvisa sotto le stelle',
          minimum: 1,
          maximum: 5,
          default: 3,
        },
        auto_cinque_stelle: {
          type: 'boolean',
          title: 'Risposte automatiche alle 5 stelle',
          description: 'Solo se il Capo ha abilitato la regola.',
          default: false,
        },
      },
    },
    values: { tono: 'caldo e professionale', soglia_alert_stelle: 3, auto_cinque_stelle: false },
  },
  'charles-xavier': {
    schema: {
      type: 'object',
      properties: {
        orario: {
          type: 'string',
          title: 'Orario del briefing',
          description: 'Formato HH:MM',
          pattern: '^([01]\\d|2[0-3]):[0-5]\\d$',
          default: '08:00',
        },
        sezioni: {
          type: 'array',
          title: 'Sezioni',
          items: {
            type: 'string',
            enum: ['agenda', 'lead GHL', 'KPI Meta', 'nuovi materiali Drive', 'priorità'],
          },
          default: ['agenda', 'lead GHL', 'KPI Meta', 'nuovi materiali Drive', 'priorità'],
        },
        include_calendar: { type: 'boolean', title: 'Includi Google Calendar', default: true },
      },
    },
    values: {
      orario: '08:00',
      sezioni: ['agenda', 'lead GHL', 'KPI Meta', 'nuovi materiali Drive', 'priorità'],
      include_calendar: true,
    },
  },
};

export const optionsFor = (slug: string) =>
  OPTION_SCHEMAS[slug] ?? { schema: GENERIC, values: { lingua: 'it', note: '' } };
