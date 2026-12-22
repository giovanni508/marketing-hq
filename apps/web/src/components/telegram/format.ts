import type {
  TelegramPhoneSnapshot,
  TelegramSimButton,
  TelegramSimChat,
  TelegramSimMessage,
} from '@/data/types';

/** Conto alla rovescia di un codice: "14:32", oppure null quando è scaduto. */
export function formatCountdown(remainingMs: number): string | null {
  if (remainingMs <= 0) return null;
  const s = Math.ceil(remainingMs / 1000);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** Durata di un vocale: "0:14". */
export function voiceClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const TME_LINK = /^https:\/\/t\.me\/[A-Za-z0-9_]{3,64}\?(?:start|startgroup)=[A-Za-z0-9_-]{1,64}$/;

/** Il link t.me del bot (e nessun altro): tutto il resto non si mostra mai come collegamento. */
export function safeTmeLink(url: string | null | undefined): string | null {
  return url && TME_LINK.test(url) ? url : null;
}

/** Forma "t.me/<bot>?start=<codice>" per mostrarlo a video senza protocollo. */
export function tmeDisplay(url: string): string {
  return url.replace(/^https:\/\//, '');
}

const APP_PATH = /^\/(?!\/)[a-z0-9\-/]*(?:\?[A-Za-z0-9=&_-]*)?$/;

export type ButtonKind =
  | { kind: 'action'; callbackData: string }
  | { kind: 'app'; href: string }
  | { kind: 'tme'; href: string }
  | { kind: 'blocked' };

/** Un pulsante in linea porta solo a un'azione, a una pagina dell'app o al bot su t.me: altro non si apre. */
export function classifyButton(b: TelegramSimButton): ButtonKind {
  if (b.callbackData) return { kind: 'action', callbackData: b.callbackData };
  if (b.url && APP_PATH.test(b.url)) return { kind: 'app', href: b.url };
  const t = safeTmeLink(b.url);
  if (t) return { kind: 'tme', href: t };
  return { kind: 'blocked' };
}

/** Ultimo messaggio di una chat (per l'anteprima nell'elenco). */
export function lastMessage(chat: TelegramSimChat): TelegramSimMessage | null {
  return chat.messages.at(-1) ?? null;
}

export function previewOf(m: TelegramSimMessage | null): string {
  if (!m) return 'Nessun messaggio';
  const who = m.from.kind === 'bot' ? '' : m.from.me ? 'Tu: ' : `${m.from.name.split(' ')[0]}: `;
  if (m.voiceSeconds != null) return `${who}Vocale ${voiceClock(m.voiceSeconds)}`;
  return `${who}${(m.text ?? '').replace(/\s+/g, ' ')}`;
}

export const chatKey = (c: Pick<TelegramSimChat, 'chatId' | 'threadId'>) => `${c.chatId}:${c.threadId ?? 0}`;

export interface DemoStep {
  id: 'persona' | 'gruppo' | 'collega' | 'ordine' | 'vai' | 'bozza';
  title: string;
  hint: string;
  done: boolean;
}

/** Il percorso della demo, dedotto da quello che c'è già nel telefono: ogni passo si spunta da solo. */
export function demoSteps(phone: TelegramPhoneSnapshot, linked: boolean): DemoStep[] {
  const groups = phone.chats.filter((c) => c.type !== 'private');
  const all = phone.chats.flatMap((c) => c.messages);
  const sent = all.filter((m) => m.from.kind === 'person' && m.from.me);
  const bot = all.filter((m) => m.from.kind === 'bot');
  // Un passo è fatto solo se la sua azione è riuscita E quelli prima sono fatti: il percorso non salta avanti
  // (un /ordine scritto prima di collegare persona e gruppo non spunta il passo 4).
  const launched = bot.some((m) =>
    // l'ordine è partito: il bot lo dice con "Partito" o, subito, con il messaggio di stato in diretta; se la diretta
    // è già conclusa lo dice l'esito finale. Non si aspetta la coda dei messaggi finali.
    /^(Partito\b|Ordine di .+ per |Ordine concluso per |(Non riuscito|Fermato|Chiuso): l.ordine)/.test(
      m.text ?? '',
    ),
  );
  const own = {
    persona: linked,
    gruppo: groups.length > 0,
    collega: groups.some((c) => c.linkedClientId != null),
    // l'ordine è "riuscito" quando il bot l'ha capito e ha chiesto conferma (o è già partito)
    ordine:
      sent.some((m) => m.voiceSeconds != null || /^\/ordine\b/i.test(m.text ?? '')) &&
      (launched || bot.some((m) => /^Ho capito\b/.test(m.text ?? ''))),
    vai: launched,
    bozza: bot.some((m) => /^Bozza pronta\b/.test(m.text ?? '')),
  };
  const order = ['persona', 'gruppo', 'collega', 'ordine', 'vai', 'bozza'] as const;
  const done = {} as Record<(typeof order)[number], boolean>;
  let before = true;
  for (const id of order) {
    before = before && own[id];
    done[id] = before;
  }
  return [
    {
      id: 'persona',
      title: 'Collega la persona',
      hint: 'In Team, scheda «Notifiche e Telegram», genera il codice; poi scrivi /start e il codice al bot, qui in privato.',
      done: done.persona,
    },
    {
      id: 'gruppo',
      title: 'Crea un gruppo finto',
      hint: 'Dall’elenco chat: «Nuovo gruppo». Il bot c’è già dentro.',
      done: done.gruppo,
    },
    {
      id: 'collega',
      title: 'Collega il gruppo a un cliente',
      hint: 'Nella scheda del cliente genera il codice, poi scrivi /collega e il codice nel gruppo.',
      done: done.collega,
    },
    {
      id: 'ordine',
      title: 'Manda un vocale o /ordine',
      hint: 'Nel gruppo: scegli «Vocale finto» e scrivi cosa deve «sentire» il trascrittore.',
      done: done.ordine,
    },
    {
      id: 'vai',
      title: 'Premi Vai',
      hint: 'Il bot ti ripete l’ordine: con Vai parte Zeno e compare il messaggio in diretta.',
      done: done.vai,
    },
    {
      id: 'bozza',
      title: 'Guarda la bozza',
      hint: 'A fine lavoro arrivano le bozze: Approva e Rifiuta solo se non sono spese.',
      done: done.bozza,
    },
  ];
}

const hmFmt = new Intl.DateTimeFormat('it-IT', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Rome',
});
export const clockTime = (iso: string) => hmFmt.format(new Date(iso));
