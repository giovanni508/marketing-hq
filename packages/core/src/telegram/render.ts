import { heroNameOf } from '../catalog/agents.ts';
import { sanitizeChatText } from '../chat/sanitize.ts';
import type { Id } from '../contracts/common.ts';
import type {
  TelegramRenderAction,
  TelegramRenderReader,
  TelegramStatusAgentLine,
} from '../contracts/ports.ts';
import {
  TELEGRAM_MESSAGE_TEXT_MAX,
  TELEGRAM_STATUS_AGENT_LINES_MAX,
  TELEGRAM_STATUS_LINE_MAX,
  type TelegramButton,
  type TelegramNotice,
  type TelegramOutboxItem,
  telegramCallbackData,
} from '../contracts/telegram.ts';

/**
 * Resa dei messaggi del bot (italiano, testo semplice: mai `parse_mode`). Ogni testo viene dal DB al momento
 * dell'invio (`TelegramRenderReader`): nei messaggi entrano solo nomi, titoli, il testo dell'ordine confermato e le
 * righe della chat già ripulite. Nessun link tranne "Apri in Live" / "Apri nell'app" verso `HQ_APP_URL`.
 */

export interface RenderedMessage {
  text: string;
  buttons: TelegramButton[][];
  /** Chiede una risposta al messaggio (motivo di un rifiuto). */
  forceReply: boolean;
  /** Hash del contenuto che conta (senza l'orario): un testo uguale al precedente non si rimanda. */
  textHash: string;
}

export interface RenderContext {
  reader: TelegramRenderReader;
  /** `HQ_APP_URL` (senza barra finale). Null = nessun link. */
  appUrl: string | null;
  now: () => Date;
}

// ---------------------------------------------------------------------------
// Utilità
// ---------------------------------------------------------------------------

/** Hash non crittografico (cyrb53) del testo: serve solo a riconoscere "uguale al precedente". */
export function textHashOf(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `h${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)}`;
}

/** Toglie i token del bot (`bot123:ABC…`) e gli URL della Bot API da un messaggio d'errore. */
export function redactSecrets(message: string): string {
  return (
    message
      .replace(/https?:\/\/api\.telegram\.org\/\S*/gi, '[url della Bot API]')
      .replace(/bot\d{3,}:[A-Za-z0-9_-]{20,}/g, 'bot[token]')
      .replace(/\b\d{6,}:[A-Za-z0-9_-]{30,}\b/g, '[token]')
      // la sola parte segreta di un token (35 caratteri che iniziano per AA), anche senza l'id davanti
      .replace(/\bAA[A-Za-z0-9_-]{30,}\b/g, '[token]')
      .slice(0, 300)
  );
}

/**
 * Testo ripulito per il gruppo: niente HTML, link, email né citazioni lunghe (`sanitizeChatText` con `noLinks`), a capo
 * schiacciati in spazi, tagliato al limite. Testo vuoto o scartato = stringa vuota.
 */
export function cleanLine(text: string, max: number): string {
  const r = sanitizeChatText(text.replace(/\s+/g, ' ').trim(), { maxLength: max, noLinks: true });
  return r.ok ? r.text : '';
}

/**
 * Insieme vietato: controlli, formato Unicode (inclusi ZWJ e i tag), uso privato, e i selettori di variante
 * U+FE00–FE0D ed E0100–E01EF (sono Mn ma con 16 valori nascondono byte). Un solo FE0E/FE0F dopo un'emoji è ammesso, due
 * di fila no. Il DB ha lo STESSO insieme (`private.telegram_text_is_clean`, migrazione 20261219002100): un test li confronta
 * su ogni code point. ZWJ resta vietato anche tra due emoji (decisione 162).
 */
const HIDDEN_CLASSES = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}]/u;
const HIDDEN_VARIATION = /[\uFE00-\uFE0D]|[\u{E0100}-\u{E01EF}]|[\uFE0E\uFE0F]{2}/u;

/**
 * Il testo contiene caratteri nascosti o di controllo (formato Unicode: bidi, zero width, tag U+E0000…; controlli e C1;
 * uso privato)? A capo e tabulazione sono ammessi. Il DB li rifiuta già alla creazione della proposta: qui è la
 * seconda barriera, perché il testo mostrato, salvato e lanciato deve essere lo stesso, senza riscritture.
 */
export function hasHiddenChars(text: string): boolean {
  return HIDDEN_CLASSES.test(text.replace(/[\n\t]/g, '')) || HIDDEN_VARIATION.test(text);
}

const LOCAL_HOST =
  /^(localhost|.*\.local|.*\.localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|\[?::1\]?)/i;

/** Telegram accetta i pulsanti URL solo verso indirizzi `https` raggiungibili: mai `localhost` né reti private. */
export function isButtonUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !LOCAL_HOST.test(u.hostname);
  } catch {
    return false;
  }
}

/** Indirizzo dell'app (senza barra finale), se è un URL valido http(s); altrimenti null. */
export function normalizeAppUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

interface AppLink {
  /** Pulsante URL (solo se l'indirizzo è `https` pubblico). */
  button: TelegramButton | null;
  /** Altrimenti una riga di testo "<etichetta>: <url>". */
  line: string | null;
}

function appLink(ctx: RenderContext, label: string, path: string): AppLink {
  if (!ctx.appUrl) return { button: null, line: null };
  const url = `${ctx.appUrl}${path}`;
  return isButtonUrl(url)
    ? { button: { kind: 'url', text: label, url }, line: null }
    : { button: null, line: `${label}: ${url}` };
}

const liveLink = (ctx: RenderContext, runId: Id | null): AppLink =>
  appLink(ctx, 'Apri in Live', runId ? `/live?run=${encodeURIComponent(runId)}` : '/live');

const clock = (d: Date): string =>
  new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' }).format(d);

function fit(text: string): string {
  return text.length <= TELEGRAM_MESSAGE_TEXT_MAX ? text : `${text.slice(0, TELEGRAM_MESSAGE_TEXT_MAX - 1)}…`;
}

function result(
  text: string,
  buttons: TelegramButton[][] = [],
  forceReply = false,
  hashOf?: string,
): RenderedMessage {
  const t = fit(text);
  return { text: t, buttons, forceReply, textHash: textHashOf(hashOf ?? t) };
}

const find = (actions: TelegramRenderAction[], kind: TelegramRenderAction['kind']) =>
  actions.find((a) => a.kind === kind && a.usedAt === null);

// ---------------------------------------------------------------------------
// Avvisi a testo fisso
// ---------------------------------------------------------------------------

/** Testo di un avviso (messaggio nel gruppo o in privato). I nomi vengono dal DB. */
export function noticeText(
  notice: TelegramNotice,
  names: { client?: string | null; person?: string | null } = {},
): string {
  const client = names.client ?? null;
  const person = names.person ?? null;
  switch (notice) {
    case 'link_hint':
      return "Non ti conosco ancora: collega il tuo account dall'app (Team → Telegram).";
    case 'help':
      return 'Comandi: /ordine <cosa fare> · un vocale · /collega <codice> · /scollega · /aiuto';
    case 'user_linked':
      return `Fatto${person ? `, ${person}` : ''}: da ora i tuoi ordini partono come te.`;
    case 'group_linked':
      return `Questo gruppo ora è di ${client ?? 'un cliente'}. Mandate un vocale o /ordine <cosa fare>: lo passo a Zeno dopo il vostro Vai.`;
    case 'group_unlinked':
      return client ? `Gruppo scollegato da ${client}.` : 'Gruppo scollegato.';
    case 'code_invalid':
      return 'Codice non valido.';
    case 'code_expired':
      return "Codice scaduto: generane uno nuovo dall'app.";
    case 'code_rate_limited':
      return "Troppi tentativi: riprova tra un'ora.";
    case 'code_wrong_kind':
      return 'Questo codice si usa altrove: quello della persona in privato con il bot, quello del gruppo nel gruppo.';
    case 'telegram_taken':
      return "Questo account Telegram è già collegato a un'altra persona.";
    case 'chat_taken':
      return 'Questo gruppo è già collegato.';
    case 'client_taken':
      return `${client ?? 'Questo cliente'} ha già un gruppo: scollegalo dall'app.`;
    case 'not_allowed':
      return 'Non hai il ruolo per farlo.';
    case 'orders_rate_limited':
      return "Troppi ordini nell'ultima ora per questo gruppo.";
    case 'order_too_long':
      return 'Ordine troppo lungo (max 1000 caratteri).';
    case 'order_empty':
      return 'Scrivi cosa fare dopo /ordine.';
    case 'voice_too_long':
      return 'Vocale troppo lungo (max 2 minuti).';
    case 'order_invalid_text':
      return 'Il testo contiene caratteri nascosti o di controllo: riscrivilo.';
    case 'no_transcriber':
      return 'Non posso ascoltare i vocali adesso: scrivilo con /ordine …';
    case 'transcription_failed':
      return 'Non sono riuscito a capire il vocale: scrivilo con /ordine …';
    case 'action_expired':
      return 'Scaduto.';
    case 'action_used':
      return 'Già usato.';
    case 'action_not_yours':
      return 'Non è tuo.';
    case 'action_stale':
      return 'Non è più in attesa.';
    case 'only_in_app':
      return "Si approva solo nell'app.";
    case 'zeno_only_managers':
      return 'Solo il Capo o il Manager del cliente.';
  }
}

// ---------------------------------------------------------------------------
// Messaggio di stato in diretta
// ---------------------------------------------------------------------------

const AGENT_STATE: Record<TelegramStatusAgentLine['state'], string> = {
  queued: 'in coda',
  working: 'al lavoro',
  waiting_approval: "attende l'ok",
  done: 'fatto',
  failed: 'non riuscito',
};

const JOB_STATE: Record<'queued' | 'running' | 'done' | 'failed' | 'cancelled', string> = {
  queued: 'in coda',
  running: 'al lavoro',
  done: 'fatto',
  failed: 'non riuscito',
  cancelled: 'fermato',
};

/**
 * Due messaggi, due compiti: il messaggio di stato (modificato, non notifica) porta il dettaglio riga per riga; il
 * messaggio finale (nuovo, notifica) è breve. Un'ultima frase che ripete soltanto lo stato ("Fatto.") non si scrive due
 * volte nella stessa riga.
 */
const GENERIC_LAST_LINE = /^(fatto|finito|concluso|completato|ok|pronto)$/;
const isGenericLastLine = (line: string, state: string): boolean => {
  const t = line
    .toLocaleLowerCase('it')
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .trim();
  return t === state.toLocaleLowerCase('it') || GENERIC_LAST_LINE.test(t);
};

async function renderStatus(statusMessageId: Id, ctx: RenderContext) {
  const v = await ctx.reader.status(statusMessageId);
  if (!v) return null;
  const requester = (await ctx.reader.proposal(v.proposal.id))?.requesterName ?? 'qualcuno';
  const order = cleanLine(v.proposal.text ?? '', 200);
  const lines: string[] = [
    `Ordine di ${cleanLine(requester, 60)} per ${cleanLine(v.clientName, 80)}`,
    `«${order}»`,
    '',
  ];
  const agents = v.agents.slice(0, TELEGRAM_STATUS_AGENT_LINES_MAX);
  const hasZeno = agents.some((a) => a.agentSlug === 'nick-fury');
  if (!hasZeno && v.jobState) lines.push(`${heroNameOf('nick-fury')} · ${JOB_STATE[v.jobState]}`);
  for (const a of agents) {
    const raw = a.lastLine ? cleanLine(a.lastLine, TELEGRAM_STATUS_LINE_MAX) : '';
    const last = raw && !isGenericLastLine(raw, AGENT_STATE[a.state]) ? raw : '';
    lines.push(`${cleanLine(a.heroName, 40)} · ${AGENT_STATE[a.state]}${last ? ` — ${last}` : ''}`);
  }
  const link = liveLink(ctx, v.runId);
  if (link.line) lines.push('', link.line);
  const body = lines.join('\n');
  const stamp = `${v.status.state === 'finished' ? 'Concluso' : 'Aggiornato'} alle ${clock(ctx.now())}`;
  // l'orario non conta per "testo uguale al precedente"
  const withStamp = `${body}\n\n${stamp}${link.button ? ' · Apri in Live' : ''}`;
  return result(withStamp, link.button ? [[link.button]] : [], false, `${body}|${v.status.state}`);
}

async function renderOrderDone(statusMessageId: Id, ctx: RenderContext) {
  const v = await ctx.reader.status(statusMessageId);
  if (!v) return null;
  const client = cleanLine(v.clientName, 80);
  const toSee = v.agents.filter((a) => a.state === 'waiting_approval').length;
  let text: string;
  switch (v.jobState) {
    case 'done':
      // breve: il dettaglio per agente sta già nel messaggio di stato (che non notifica: questo sì)
      text = `Ordine concluso per ${client}.${toSee > 0 ? ` Bozze da vedere: ${toSee}.` : ''}`;
      break;
    case 'failed': {
      const why = v.proposal.failureReason ? cleanLine(v.proposal.failureReason, 140) : '';
      text = `Non riuscito: l'ordine per ${client} non è andato a buon fine${why ? ` (${why})` : ': guarda i dettagli in Live'}.`;
      break;
    }
    case 'cancelled':
      text = `Fermato: l'ordine per ${client} è stato annullato.`;
      break;
    default:
      text = `Chiuso: la diretta dell'ordine per ${client} è finita (tempo massimo). Il lavoro può continuare: guarda Live.`;
  }
  const link = liveLink(ctx, v.runId);
  if (link.line) text += `\n\n${link.line}`;
  return result(text, link.button ? [[link.button]] : []);
}

// ---------------------------------------------------------------------------
// [Accendi Zeno] (contratti 1.7, decisione 204)
// ---------------------------------------------------------------------------

async function renderZenoEnable(
  item: TelegramOutboxItem,
  intent: Extract<TelegramOutboxItem['intent'], { type: 'zeno_enable' }>,
  ctx: RenderContext,
): Promise<RenderedMessage | null> {
  const r = ctx.reader;
  const v = await r.proposal(intent.proposalId);
  if (!v) return null;
  const client = cleanLine(v.clientName, 80);
  const name =
    intent.forUserId && item.workspaceId ? await r.personName(item.workspaceId, intent.forUserId) : null;
  const who = name ? cleanLine(name, 60) : '';
  switch (intent.step) {
    case 'ask': {
      // la conferma ha senso solo finché l'ordine è "non partito" (se un altro l'ha già acceso, non si manda)
      if (item.method !== 'send' || v.proposal.status !== 'failed') return null;
      const actions = await r.actionsOf(item.id);
      const yes = find(actions, 'zeno_enable_confirm');
      const no = find(actions, 'zeno_enable_cancel');
      const row: TelegramButton[] = [];
      if (yes) row.push({ kind: 'callback', text: 'Sì', data: telegramCallbackData(yes.token) });
      if (no) row.push({ kind: 'callback', text: 'No', data: telegramCallbackData(no.token) });
      return result(
        `Accendo Zeno per ${client}? Poi l'ordine torna qui da confermare.${who ? ` (${who})` : ''}`,
        row.length ? [row] : [],
      );
    }
    case 'enabled':
      return result(`Zeno acceso per ${client}${who ? ` da ${who}` : ''}.`);
    case 'cancelled':
      return result('Annullato: Zeno resta spento.');
    case 'failed':
      return result(`Zeno non acceso per ${client}: riprova o accendilo dall'app.`);
    case 'offer_closed':
      return result(
        `Non partito: Zeno era spento per ${client}. Ora è acceso${who ? ` (da ${who})` : ''}: l'ordine è riproposto qui sotto.`,
      );
  }
}

// ---------------------------------------------------------------------------
// Resa di un elemento della coda
// ---------------------------------------------------------------------------

/** Testo e pulsanti di un elemento della coda (null = niente da mandare: lo stato è cambiato nel frattempo). */
export async function renderOutboxItem(
  item: TelegramOutboxItem,
  ctx: RenderContext,
): Promise<RenderedMessage | null> {
  const intent = item.intent;
  const r = ctx.reader;
  switch (intent.type) {
    case 'order_proposal': {
      const v = await r.proposal(intent.proposalId);
      if (v?.proposal.status !== 'pending' || !v.proposal.text || hasHiddenChars(v.proposal.text))
        return null;
      const actions = await r.actionsOf(item.id);
      const go = find(actions, 'order_go');
      const cancel = find(actions, 'order_cancel');
      const buttons: TelegramButton[] = [];
      if (go) buttons.push({ kind: 'callback', text: 'Vai', data: telegramCallbackData(go.token) });
      if (cancel)
        buttons.push({ kind: 'callback', text: 'Annulla', data: telegramCallbackData(cancel.token) });
      return result(
        `Ho capito: «${v.proposal.text}». Lo passo a Zeno per ${cleanLine(v.clientName, 80)}?`,
        buttons.length ? [buttons] : [],
      );
    }
    case 'order_outcome': {
      const v = await r.proposal(intent.proposalId);
      if (!v) return null;
      const client = cleanLine(v.clientName, 80);
      const who = v.confirmerName ? cleanLine(v.confirmerName, 60) : null;
      switch (v.proposal.status) {
        case 'launched': {
          // solo la nota della pulizia ("lanciato, ma non riesco a seguirlo…"): il motivo di un job scaduto dopo il
          // lancio (trigger 20261220000100) è dell'esito finale, non di "Partito"
          const note = v.proposal.failureReason?.startsWith('lanciato, ')
            ? ` ${cleanLine(v.proposal.failureReason, 200)}`
            : '';
          return result(`Partito: Zeno è al lavoro per ${client}.${note}`);
        }
        case 'cancelled':
          return result(who ? `Annullato da ${who}.` : 'Annullato.');
        case 'expired':
          return result('Scaduto: rimandalo se serve.');
        case 'failed': {
          const text = `Non partito: ${cleanLine(v.proposal.failureReason ?? 'lancio non riuscito', 300)}`;
          // Zeno spento per il cliente: [Accendi Zeno] se il DB l'ha legato a questo messaggio (decisione 204)
          const enable = find(await r.actionsOf(item.id), 'zeno_enable');
          if (!enable || Date.parse(enable.expiresAt) <= ctx.now().getTime()) return result(text);
          return result(`${text}\nIl Capo o il Manager del cliente può accenderlo da qui.`, [
            [{ kind: 'callback', text: 'Accendi Zeno', data: telegramCallbackData(enable.token) }],
          ]);
        }
        default:
          return null;
      }
    }
    case 'zeno_enable':
      return renderZenoEnable(item, intent, ctx);
    case 'status':
      return renderStatus(intent.statusMessageId, ctx);
    case 'order_done':
      return renderOrderDone(intent.statusMessageId, ctx);
    case 'agent_message': {
      const m = await r.chatMessage(intent.chatMessageId);
      if (!m || (m.kind !== 'question' && m.kind !== 'alert')) return null;
      const text = cleanLine(m.text, 280);
      if (!text) return null;
      const who = cleanLine(m.authorName, 60);
      // le frasi del sistema iniziano già con il nome ("Nilo segnala: …"): non lo si ripete
      const named = who !== '' && text.toLocaleLowerCase('it').startsWith(`${who.toLocaleLowerCase('it')} `);
      let out = named
        ? text
        : m.kind === 'question'
          ? `${who} chiede: ${text}`
          : `${who} segnala un problema: ${text}`;
      const link = liveLink(ctx, m.runId);
      if (link.line) out += `\n\n${link.line}`;
      return result(out, link.button ? [[link.button]] : []);
    }
    case 'draft_ready': {
      const d = await r.draft(intent.draftId);
      if (d?.status !== 'pending') return null;
      const title = cleanLine(d.title, 140) || 'senza titolo';
      let text = `Bozza pronta: ${title} (${cleanLine(d.heroName, 40)}).`;
      const rows: TelegramButton[][] = [];
      const app = appLink(ctx, "Apri nell'app", '/approvazioni');
      if (app.button) rows.push([app.button]);
      if (app.line) text += `\n${app.line}`;
      if (d.requiresCapo) {
        text += "\nSi approva solo nell'app.";
      } else {
        const actions = await r.actionsOf(item.id);
        const approve = find(actions, 'draft_approve');
        const reject = find(actions, 'draft_reject');
        const row: TelegramButton[] = [];
        if (approve)
          row.push({ kind: 'callback', text: 'Approva', data: telegramCallbackData(approve.token) });
        if (reject) row.push({ kind: 'callback', text: 'Rifiuta', data: telegramCallbackData(reject.token) });
        if (row.length) rows.push(row);
      }
      return result(text, rows);
    }
    case 'draft_confirm': {
      if (item.method === 'edit') return result('Annullato: nessuna decisione presa.');
      const d = await r.draft(intent.draftId);
      if (d?.status !== 'pending') return null;
      const title = cleanLine(d.title, 140) || 'senza titolo';
      const who = item.workspaceId ? await r.personName(item.workspaceId, intent.forUserId) : null;
      const suffix = who ? ` (${cleanLine(who, 60)})` : '';
      const actions = await r.actionsOf(item.id);
      const cancel = find(actions, 'draft_confirm_cancel');
      const cancelBtn: TelegramButton[] = cancel
        ? [{ kind: 'callback', text: 'Annulla', data: telegramCallbackData(cancel.token) }]
        : [];
      if (intent.decision === 'approve') {
        const yes = find(actions, 'draft_approve_confirm');
        const row: TelegramButton[] = [];
        if (yes) row.push({ kind: 'callback', text: 'Sì, approva', data: telegramCallbackData(yes.token) });
        row.push(...cancelBtn);
        return result(`Sicuro di approvare «${title}»?${suffix}`, row.length ? [row] : []);
      }
      return result(
        `Perché rifiuti «${title}»? Rispondi a questo messaggio con il motivo.${suffix}`,
        cancelBtn.length ? [cancelBtn] : [],
        true,
      );
    }
    case 'draft_outcome': {
      const d = await r.draft(intent.draftId);
      if (!d) return null;
      const title = cleanLine(d.title, 140) || 'senza titolo';
      const who = d.decidedByName ? ` da ${cleanLine(d.decidedByName, 60)}` : '';
      if (d.status === 'pending') return null;
      if (d.status === 'rejected') {
        const why = d.decisionReason ? `: ${cleanLine(d.decisionReason, 140)}` : '';
        return result(`${title}\nBozza rifiutata${who}${why}.`);
      }
      return result(`${title}\nBozza approvata${who}.`);
    }
    case 'notice': {
      const [client, person] = await Promise.all([
        intent.clientId ? r.clientName(intent.clientId) : null,
        intent.userId && item.workspaceId ? r.personName(item.workspaceId, intent.userId) : null,
      ]);
      return result(
        noticeText(intent.notice, {
          client: client ? cleanLine(client, 80) : null,
          person: person ? cleanLine(person, 60) : null,
        }),
      );
    }
    case 'callback_answer':
      // non è un messaggio: lo manda `answerCallbackQuery` (vedi `callbackAnswerText`)
      return null;
  }
}

/** Testo breve della risposta a un tocco (null = risposta silenziosa). */
export function callbackAnswerText(notice: TelegramNotice | null): string | null {
  return notice ? noticeText(notice) : null;
}
