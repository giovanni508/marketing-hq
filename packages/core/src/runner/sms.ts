import type { ExpectedWriteCall } from '../guard/policy.ts';

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Alfabeto base GSM 03.38 (1 septetto per carattere). */
const GSM_BASIC = new Set(
  [
    '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡',
    'ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà',
  ].join(''),
);
/** Estensione GSM: € [ ] { } \ ^ ~ | (e salto pagina) valgono 2 septetti (ESC + carattere). */
const GSM_EXTENDED = new Set('€[]{}\\^~|\f');

/**
 * Segmenti di un SMS. GSM a 7 bit: 160 septetti (153 per segmento se concatenato), con i caratteri estesi
 * (€ [ ] { } \ ^ ~ | ) che ne contano 2 e non si spezzano tra due segmenti. Se c'è anche solo un carattere fuori
 * dall'alfabeto GSM (emoji, virgolette tipografiche, accentate non GSM) l'intero messaggio è UCS-2: 70 unità UTF-16
 * (67 concatenato), le emoji ne contano 2 e non si spezzano.
 */
export function smsSegments(text: string): number {
  const chars = [...text];
  const gsm = chars.every((c) => GSM_BASIC.has(c) || GSM_EXTENDED.has(c));
  const [single, multi] = gsm ? [160, 153] : [70, 67];
  const size = (c: string): number => (gsm ? (GSM_EXTENDED.has(c) ? 2 : 1) : c.length);
  const total = chars.reduce((n, c) => n + size(c), 0);
  if (total <= single) return 1;
  let segments = 1;
  let used = 0;
  for (const c of chars) {
    const w = size(c);
    if (used + w > multi) {
      segments++;
      used = 0;
    }
    used += w;
  }
  return segments;
}

/**
 * La chiamata approvata invia un SMS di GHL (`send-a-new-message` con `body.type` SMS)? Gli SMS si pagano a
 * segmento: l'esecuzione passa dal gate di spesa. Altri canali (email, WhatsApp) non sono eseguibili da una run.
 */
export function smsSendOf(call: Pick<ExpectedWriteCall, 'input'>): { segments: number } | null {
  const input = call.input;
  if (input.operationId !== 'send-a-new-message') return null;
  const params = input.params;
  const body = isObj(params) ? params.body : undefined;
  if (!isObj(body) || typeof body.type !== 'string' || body.type.toUpperCase() !== 'SMS') return null;
  return { segments: smsSegments(typeof body.message === 'string' ? body.message : '') };
}

/**
 * Tutti gli SMS di una bozza, che può portare più chiamate: è il conto che vede chi approva e quello che passa dal gate
 * di spesa. Null se nessuna chiamata invia SMS.
 */
export function smsSendsOf(calls: ReadonlyArray<Pick<ExpectedWriteCall, 'input'>>): {
  segments: number;
} | null {
  const segments = calls.reduce((n, c) => n + (smsSendOf(c)?.segments ?? 0), 0);
  return segments > 0 ? { segments } : null;
}
