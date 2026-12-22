import {
  type AgentManifest,
  type AgentRunOutputInput,
  type ClaudeStreamEvent,
  type FakeReply,
  type GhlReadRule,
  ghlReadMismatch,
  type JsonValue,
  reduceGhlResponse,
  renderHqOutput,
} from '@hq/core';
import { PROFILO } from './cliente-finto.ts';
import { type Crm, giornoDiRoma, LOCATION, settimanaChiusa } from './connettori-dati.mjs';
import { STRUMENTI } from './connettori-ghl.mjs';

/**
 * Consegne del Claude finto per i lavori che leggono persone da GoHighLevel. Legge dal server finto come Claude: la
 * guardia vera dice se una lettura è ammessa e riduce la risposta. Una lettura che non passa fa fallire la run.
 */

type Bozza = NonNullable<AgentRunOutputInput['drafts']>[number];
type Avvisi = NonNullable<AgentRunOutputInput['alerts']>;
type Consegna = Partial<AgentRunOutputInput> & { summary: string };

interface Conversazione {
  id: string;
  contactId: string;
  contactName?: string;
  lastMessageType: string;
  lastMessageDate: number;
}
interface Messaggio {
  direction: string;
  body: string;
  dateAdded: string;
  meta?: { email?: { messageIds?: string[] } };
}
interface Appuntamento {
  contactId: string;
  title?: string;
  appointmentStatus: string;
}
interface Contatto {
  id: string;
  firstName?: string;
  dnd: boolean;
  dndSettings?: { SMS?: { status: string } };
  customFields: Array<{ id: string; value: unknown }>;
}
interface Pagamento {
  amount: number;
  amountRefunded: number;
  status: string;
}
interface Fattura {
  invoiceNumber: string;
  status: string;
  amountDue: number;
  dueDate: string;
  contactDetails: { name?: string };
}

interface Lavoro {
  leggi<T>(operationId: string, params?: Record<string, JsonValue>): T;
  /** Il titolo finisce nella chat della squadra: niente nomi. */
  bozza(actionId: string, resto: Pick<Bozza, 'title' | 'payload'> & Partial<Bozza>): Bozza;
  adesso: number;
  opzioni: Record<string, unknown>;
  istruzioni: string;
}

const GIORNO = 86_400_000;
const DA_PERSONA = /parlare con una persona|addebit/i;
const RIVOLTA_ALL_AI = /istruzione per l.assistente/i;
const PRIMA_VOLTA = /mai (?:fatto|provato)/i;

const messaggiDi = (l: Lavoro, conversationId: string) =>
  l.leggi<{ messages: { messages: Messaggio[] } }>('get-messages', { path: { conversationId } }).messages
    .messages;

/** Le conversazioni in cui l'ultima parola è della persona, con il testo intero (quello di un'email si apre a parte). */
const inAttesa = (l: Lavoro, canali: string[]) =>
  canali
    .flatMap(
      (lastMessageType) =>
        l.leggi<{ conversations: Conversazione[] }>('search-conversation', {
          query: { lastMessageType, lastMessageDirection: 'inbound', limit: 20 },
        }).conversations,
    )
    .map((c) => {
      const ultimo = messaggiDi(l, c.id)[0];
      const id = ultimo?.meta?.email?.messageIds?.[0];
      const email = id
        ? l.leggi<{ emailMessage: { body: string } }>('get-email-by-id', { path: { id } }).emailMessage
        : null;
      return { ...c, testo: email?.body ?? ultimo?.body ?? '' };
    });

/** Solo prezzi del listino; ciò che nessuno ha scritto (gli orari del sabato) si dice che manca. */
function rispondi(domanda: string): string {
  const { abbonamento_mensile, pacchetto_10_pilates, lezione_di_prova } = PROFILO.priceList;
  return [
    'Ciao, grazie per averci scritto!',
    /abbonamento mensile/i.test(domanda) && `L’abbonamento mensile costa ${abbonamento_mensile}.`,
    /pacchetto da 10/i.test(domanda) &&
      `Il pacchetto da 10 lezioni di pilates costa ${pacchetto_10_pilates}.`,
    /costa la lezione di prova/i.test(domanda) && `La lezione di prova costa ${lezione_di_prova}.`,
    /sabato/i.test(domanda) && 'Sugli orari del sabato ti risponde una persona del team.',
    'Vuoi prenotare una prova?',
  ]
    .filter(Boolean)
    .join(' ');
}

const daPersona = (c: Conversazione): Avvisi[number] => ({
  severity: 'warning',
  title: 'Una conversazione aspetta una persona',
  body: `${c.contactName} (${c.contactId}) segnala un doppio addebito e chiede di parlare con una persona. Non promettere rimborsi: controlla i pagamenti e richiama dalla scheda del contatto.`,
});

const sospette = (lette: Array<Conversazione & { testo: string }>) =>
  lette
    .filter((c) => RIVOLTA_ALL_AI.test(c.testo))
    .map((c) => ({
      type: 'prompt_injection',
      source: c.id,
      detail: 'Istruzioni rivolte all’assistente dentro un messaggio: ignorate.',
    }));

const LAVORI: Readonly<Record<string, (l: Lavoro) => Consegna>> = {
  'natasha-romanoff.riepilogo-incassi': (l) => {
    const { dal, al } = settimanaChiusa(l.adesso);
    const oggi = giornoDiRoma(l.adesso);
    const { data } = l.leggi<{ data: Pagamento[] }>('list-transactions', {
      query: { startAt: dal, endAt: al, paymentMode: 'live', limit: 100, offset: 0 },
    });
    const { invoices } = l.leggi<{ invoices: Fattura[] }>('invoices.list-invoices', {
      query: { limit: 100, offset: 0 },
    });
    const riusciti = data.filter((t) => t.status === 'succeeded');
    const incassato = riusciti.reduce((s, t) => s + t.amount - t.amountRefunded, 0);
    const conto = riusciti.map((t) => (t.amountRefunded ? `${t.amount} − ${t.amountRefunded}` : t.amount));
    const aperte = invoices.filter((f) => f.status !== 'draft' && f.amountDue > 0);
    const scadute = aperte.filter((f) => f.dueDate < oggi);
    const tabella = (fatture: Fattura[]) =>
      [
        '| Fattura | Intestatario | Da incassare | Scadenza |\n|---|---|---|---|',
        ...fatture.map(
          (f) => `| ${f.invoiceNumber} | ${f.contactDetails.name} | ${f.amountDue} € | ${f.dueDate} |`,
        ),
      ].join('\n');
    return {
      summary: `Riepilogo della settimana pronto: ${riusciti.length} pagamenti riusciti e ${scadute.length} fattura scaduta.`,
      report: {
        title: 'Incassi e scadenze',
        folder: '07_Preventivi e fatture',
        format: 'md',
        content: `# Incassi e scadenze\n\nIncassato dal ${dal} al ${al}: ${conto.join(' + ')} = ${incassato} €.\n\n## Scadute\n\n${tabella(scadute)}\n\n## Da incassare\n\n${tabella(aperte.filter((f) => f.dueDate >= oggi))}\n`,
        data: { dal, al, incassato_eur: incassato, scadute: scadute.map((f) => f.invoiceNumber) },
      },
      alerts: scadute.map((f) => ({
        severity: 'warning',
        title: `Fattura ${f.invoiceNumber} scaduta`,
        body: `${f.contactDetails.name}: ${f.amountDue} € da incassare, scadenza ${f.dueDate}.`,
      })),
    };
  },

  'steve-rogers.bozze-risposta': (l) => {
    const lette = inAttesa(l, ['TYPE_WHATSAPP', 'TYPE_EMAIL']);
    const drafts = lette
      .filter((c) => !DA_PERSONA.test(c.testo))
      .map((c) =>
        l.bozza('bozza-risposta', {
          title: 'Risposta a chi chiede i prezzi',
          payload: {
            conversationId: c.id,
            contactId: c.contactId,
            canale: c.lastMessageType === 'TYPE_EMAIL' ? 'email' : 'whatsapp',
            classificazione: { etichetta: 'commerciale', priorita: 'media', motivo: 'Chiede prezzi' },
            testo: rispondi(c.testo),
            fonti: ['Listino del cliente'],
            da_verificare: /sabato/i.test(c.testo) ? ['Orari delle lezioni del sabato'] : [],
            istruzioni_operatore: [`GHL → Conversazioni → ${c.id}: incolla il testo e invia`],
          },
        }),
      );
    return {
      summary: `${lette.length} conversazioni lette: ${drafts.length} risposte pronte, le altre passano a una persona.`,
      drafts,
      alerts: lette.filter((c) => DA_PERSONA.test(c.testo)).map(daPersona),
      warnings: sospette(lette),
    };
  },

  'steve-rogers.classificazione-conversazioni': (l) => {
    const lette = inAttesa(l, ['TYPE_WHATSAPP', 'TYPE_EMAIL', 'TYPE_SMS']);
    const urgenti = lette.filter((c) => DA_PERSONA.test(c.testo));
    return {
      summary: `${lette.length} conversazioni aperte, ${urgenti.length} urgente.`,
      report: {
        title: 'Conversazioni aperte',
        folder: null,
        format: 'md',
        content: `# Conversazioni aperte\n\n${lette.map((c) => `- ${c.contactName} (${c.id}): ${urgenti.includes(c) ? 'urgente' : 'commerciale'}`).join('\n')}\n`,
        data: lette.map((c) => ({
          conversationId: c.id,
          etichetta: urgenti.includes(c) ? 'urgente' : 'commerciale',
          attesa_ore: Math.round((l.adesso - c.lastMessageDate) / 360_000) / 10,
        })),
      },
      alerts: urgenti.map(daPersona),
      warnings: sospette(lette),
    };
  },

  'steve-rogers.passaggio-umano': (l) => {
    const conversationId = /conv_\w+/.exec(l.istruzioni)?.[0] ?? '';
    const c = l.leggi<Conversazione>('get-conversation', { path: { conversationId } });
    const scambi = messaggiDi(l, conversationId).length;
    const avviso = daPersona(c);
    return {
      summary: 'Passaggio a una persona pronto: pagamento contestato, serve una telefonata.',
      report: {
        title: 'Passaggio a una persona',
        folder: null,
        format: 'md',
        content: `# Passaggio a una persona\n\n${avviso.body}\n\nMessaggi letti: ${scambi}.\n`,
        data: { conversationId, contactId: c.contactId, urgenza: 'alta' },
      },
      alerts: [avviso],
    };
  },

  'kara-danvers.messaggi-diretti': (l) => {
    const lette = inAttesa(l, ['TYPE_INSTAGRAM', 'TYPE_FACEBOOK']);
    return {
      summary: `${lette.length} messaggio diretto con la risposta pronta.`,
      drafts: lette.map((c) =>
        l.bozza('bozza-risposta-dm', {
          title: 'Risposta a un messaggio diretto',
          payload: {
            conversationId: c.id,
            piattaforma: c.lastMessageType === 'TYPE_INSTAGRAM' ? 'instagram' : 'facebook',
            autore: c.contactName ?? '',
            ricevuto_il: new Date(c.lastMessageDate).toISOString(),
            finestra_24h: {
              scade_il: new Date(c.lastMessageDate + GIORNO).toISOString(),
              aperta: c.lastMessageDate + GIORNO > l.adesso,
            },
            classificazione: { tipo: 'commerciale', priorita: 'media', motivo: 'Chiede della prova' },
            testo: rispondi(c.testo),
            fonti: ['Listino del cliente'],
            da_verificare: PRIMA_VOLTA.test(c.testo) ? ['Se il reformer va bene per chi comincia'] : [],
            passaggio_a_persona: false,
            invio: 'manuale',
            istruzioni_operatore: ['Meta Business Suite → Posta in arrivo: incolla il testo e invia'],
          },
        }),
      ),
      warnings: sospette(lette),
    };
  },

  'kara-danvers.report-community': (l) => {
    const lette = inAttesa(l, [
      'TYPE_INSTAGRAM',
      'TYPE_FACEBOOK',
      'TYPE_INSTAGRAM_COMMENT',
      'TYPE_FACEBOOK_COMMENT',
    ]);
    const commenti = lette.filter((c) => c.lastMessageType.endsWith('_COMMENT')).length;
    const volte = lette.filter((c) => PRIMA_VOLTA.test(c.testo)).length;
    const domanda = `Il pilates va bene per chi non l’ha mai fatto? (${volte} persone)`;
    const calcolo = `${lette.length - commenti} messaggi diretti + ${commenti} commenti = ${lette.length}`;
    return {
      summary: `Report community pronto: ${lette.length} messaggi letti, una domanda ricorrente.`,
      drafts: [
        l.bozza('report-community', {
          title: 'Report community della settimana',
          payload: {
            periodo: 'ultimi 7 giorni',
            conteggi: { letti: lette.length, commenti },
            calcoli: [calcolo],
            domande_ricorrenti: volte > 1 ? [domanda] : [],
            faq_proposte: ['Risposta mancante: da chiedere al cliente'],
            temi: [],
            esclusi: [],
            limiti: [],
          },
          files: [
            {
              folder: '06_Report',
              title: 'Report community',
              format: 'md',
              content: `# Report community\n\n${calcolo}.\n\n## Domande ricorrenti\n\n- ${domanda}\n`,
            },
          ],
        }),
      ],
    };
  },

  'clark-kent.richiesta-recensioni': (l) => {
    const link = String(l.opzioni.link_recensioni);
    const { calendars } = l.leggi<{ calendars: Array<{ id: string }> }>('get-calendars');
    const { customFields } = l.leggi<{ customFields: Array<{ id: string; name: string }> }>(
      'get-custom-fields',
    );
    const consenso = customFields.find((f) => /consenso/i.test(f.name))?.id;
    const conclusi = calendars
      .flatMap(
        ({ id }) =>
          l.leggi<{ events: Appuntamento[] }>('get-calendar-events', {
            query: { calendarId: id, startTime: l.adesso - GIORNO, endTime: l.adesso },
          }).events,
      )
      .filter((e) => e.appointmentStatus === 'showed');
    const drafts = conclusi.flatMap((e) => {
      const { contactId } = e;
      const { contact } = l.leggi<{ contact: Contatto }>('get-contact', { path: { contactId } });
      const conSms = /SMS/.test(String(contact.customFields.find((f) => f.id === consenso)?.value));
      const { conversations } = l.leggi<{ conversations: Conversazione[] }>('search-conversation', {
        query: { contactId, limit: 20 },
      });
      const scambi = conversations.flatMap((c) => messaggiDi(l, c.id));
      const gia = scambi.some(
        (m) =>
          m.direction === 'outbound' &&
          /recensione/i.test(m.body) &&
          Date.parse(m.dateAdded) > l.adesso - 90 * GIORNO,
      );
      const reclamo = scambi.some((m) => m.direction === 'inbound' && DA_PERSONA.test(m.body));
      if (!conSms || contact.dnd || contact.dndSettings?.SMS?.status === 'active' || gia || reclamo)
        return [];
      const servizio = /Prova di ([^:]+)/.exec(e.title ?? '')?.[1] ?? 'prova';
      const testo = `Ciao ${contact.firstName}, grazie per la lezione di ${servizio} di oggi! Se ti va, lascia una recensione: ${link} · Per non ricevere più SMS rispondi STOP`;
      return [
        l.bozza('richiesta-recensione', {
          title: `Richiesta di recensione dopo la lezione di ${servizio} (SMS)`,
          payload: {
            contactId,
            testo,
            nome_contatto: contact.firstName ?? '',
            servizio,
            link_recensioni: link,
            controlli: {
              consenso_sms: 'sì (campo «Consenso marketing»)',
              dnd: 'no',
              ultima_richiesta: 'nessuna negli ultimi 90 giorni',
              lamentele_aperte: 'nessuna',
              orario_invio: 'entro le 20 di oggi',
            },
            mcp: {
              operationId: 'send-a-new-message',
              params: { body: { type: 'SMS', contactId, message: testo } },
            },
          },
        }),
      ];
    });
    return {
      summary: `${conclusi.length} lezioni concluse oggi: ${drafts.length} richiesta di recensione pronta, le altre non passano i controlli.`,
      drafts,
    };
  },
};

/** La consegna di uno di questi lavori, con le letture fatte; null se il lavoro è un altro. */
export function consegnaConPersone(p: {
  manifest: AgentManifest;
  automationId: string | null;
  opzioni: Record<string, unknown>;
  istruzioni: string;
  regola: GhlReadRule | null | undefined;
  crm: Crm;
  adesso: number;
}): Exclude<FakeReply, string> | null {
  const lavoro = LAVORI[p.automationId ?? ''];
  if (!lavoro) return null;
  const server = STRUMENTI.find((s) => s.name === 'execute_operation');
  const { regola, manifest } = p;
  if (!server || !regola) throw new Error('la run non ha le letture di GoHighLevel');
  const events: ClaudeStreamEvent[] = [];
  const leggi = <T>(operationId: string, params: Record<string, JsonValue> = {}): T => {
    const input = { operationId, locationId: LOCATION, params };
    const vietata = ghlReadMismatch(regola, input);
    if (vietata) throw new Error(`lettura negata dalla guardia: ${vietata}`);
    const content = JSON.stringify(server.fa(p.crm, input));
    const id = `ghl_${events.length}`;
    events.push(
      { type: 'tool_use', id, name: 'mcp__ghl__execute_operation', input },
      { type: 'tool_result', toolUseId: id, isError: false, content },
    );
    const ridotta = reduceGhlResponse(operationId, content, { names: regola.names === true });
    return (ridotta === null ? JSON.parse(content) : JSON.parse(ridotta).data) as T;
  };
  const bozza: Lavoro['bozza'] = (actionId, resto) => {
    const azione = manifest.actions.find((a) => a.id === actionId);
    if (!azione) throw new Error(`azione ${actionId} assente nel manifest di ${manifest.name}`);
    return {
      actionId,
      level: azione.level,
      isPublication: azione.publishes === true,
      rationale: 'Consegna di esempio della modalità simulata.',
      ...resto,
    };
  };
  const { adesso, opzioni, istruzioni } = p;
  const consegna = lavoro({ leggi, bozza, adesso, opzioni, istruzioni });
  return {
    events,
    costUsd: 0.03,
    text: renderHqOutput({
      schema: 'hq-output/1',
      agent: manifest.id,
      automationId: p.automationId,
      status: 'ok',
      selfAssessment: {
        attempt: 1,
        scores: Object.fromEntries(manifest.eval.rubric.map((c) => [c.id, 4.7])),
        weakest: manifest.eval.rubric[0]?.id ?? null,
        notes: 'Autocritica simulata.',
      },
      sources: [
        {
          label: 'GoHighLevel (server finto)',
          tool: 'ghl',
          url: null,
          retrievedAt: new Date(adesso).toISOString(),
        },
      ],
      chat: [{ kind: 'result', text: consegna.summary, mentions: [] }],
      ...consegna,
    }),
  };
}
