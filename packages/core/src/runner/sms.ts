import type { ExpectedWriteCall } from '../guard/policy.ts';

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Segmenti di un SMS: 160 caratteri (153 se concatenato) in GSM, 70 (67) se ci sono caratteri fuori dall'alfabeto GSM. */
export function smsSegments(text: string): number {
  // approssimazione prudente: ogni carattere fuori da ASCII stampabile, accentate italiane GSM escluse, porta a UCS-2
  const gsm = /^[\n\r\u0020-\u007E£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ¤¡ÄÖÑÜ§¿äöñüà€]*$/;
  const [single, multi] = gsm.test(text) ? [160, 153] : [70, 67];
  const len = [...text].length;
  return len <= single ? 1 : Math.ceil(len / multi);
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
