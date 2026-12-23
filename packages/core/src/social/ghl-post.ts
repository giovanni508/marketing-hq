import { callFileRef, callUploadRef } from '../guard/call-files.ts';
import { jsonEqual } from '../guard/json-equal.ts';

/**
 * Un post su Facebook e Instagram con il pianificatore social di GoHighLevel (decisione 562).
 *
 * Le chiamate si ricavano tutte da ciò che la bozza mostra (testo, file, data, account): chi approva vede il post, la
 * guardia rifà le chiamate dallo stesso contenuto e lascia passare solo quelle. Sempre programmato, mai «pubblica ora».
 */

/** Azione che programma un post: `wanda-maximoff.pubblica-post`. */
export const SOCIAL_POST_ACTION = 'pubblica-post';
export const GHL_UPLOAD_OPERATION = 'upload-media-content';
export const GHL_POST_OPERATION = 'create-post';

export const SOCIAL_POST_FORMATS = ['post', 'carosello', 'reel', 'storia'] as const;
export type SocialPostFormat = (typeof SOCIAL_POST_FORMATS)[number];
export type SocialPostChannel = 'facebook' | 'instagram';

/** Peso massimo di un file nella libreria di GoHighLevel. */
export const SOCIAL_MEDIA_MAX_BYTES = 25 * 1024 * 1024;
/** Limite di Instagram, il più stretto dei due. */
export const SOCIAL_CAPTION_MAX = 2200;
export const SOCIAL_HASHTAG_MAX = 30;
export const SOCIAL_CAROUSEL_MAX = 10;

export interface SocialPostMedia {
  driveFileId: string;
  nome: string;
  tipo: string;
  url?: string;
}

export interface SocialPostAccount {
  /** Id dell'account nel pianificatore social di GoHighLevel. */
  id: string;
  canale: SocialPostChannel;
  nome: string;
}

/** Il contenuto di una bozza `pubblica-post`. */
export interface SocialPostPayload {
  socialPlanId: string;
  itemRef: string;
  canali: SocialPostChannel[];
  formato: SocialPostFormat;
  scheduledAt: string;
  /** Testo con gli hashtag in fondo. Le storie non ne hanno. */
  caption?: string;
  media: SocialPostMedia[];
  /** Dove esce e a nome di chi: assenti se il post si pubblica a mano. */
  account?: SocialPostAccount[];
  utente?: { id: string; nome: string };
  locationId?: string;
  istruzioni_operatore?: string[];
  mcp?: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const IMAGE_TYPES: readonly string[] = ['image/jpeg', 'image/png'];
const VIDEO_TYPES: readonly string[] = ['video/mp4'];
const TYPE_OF: Record<SocialPostFormat, string> = {
  post: 'post',
  carosello: 'post',
  reel: 'reel',
  storia: 'story',
};

/** La forma del contenuto è quella di un post (i valori li controlla `socialPostIssues`). */
export function isSocialPostPayload(v: unknown): v is SocialPostPayload {
  return (
    isObj(v) &&
    typeof v.itemRef === 'string' &&
    typeof v.scheduledAt === 'string' &&
    Array.isArray(v.canali) &&
    (SOCIAL_POST_FORMATS as readonly unknown[]).includes(v.formato) &&
    Array.isArray(v.media) &&
    v.media.every(
      (m) =>
        isObj(m) &&
        typeof m.driveFileId === 'string' &&
        typeof m.nome === 'string' &&
        typeof m.tipo === 'string',
    )
  );
}

/** Cosa le piattaforme rifiuterebbero, in parole semplici. Vuoto = si può programmare. */
export function socialPostIssues(p: SocialPostPayload): string[] {
  const out: string[] = [];
  const caption = p.caption ?? '';
  const n = p.media.length;
  if (p.formato === 'storia') {
    if (caption !== '') out.push('una storia non ha testo: va scritto dentro l’immagine');
    if (n !== 1) out.push('una storia ha un solo file');
  } else if (caption.trim() === '') out.push('manca il testo');
  if (p.formato === 'reel' && (n !== 1 || !VIDEO_TYPES.includes(p.media[0]?.tipo ?? '')))
    out.push('un reel ha un solo video MP4');
  if (p.formato === 'carosello' && (n < 2 || n > SOCIAL_CAROUSEL_MAX))
    out.push(`un carosello ha da 2 a ${SOCIAL_CAROUSEL_MAX} immagini`);
  if (p.formato === 'post' && n > 1) out.push('un post ha un solo file: con più immagini è un carosello');
  if (n === 0 && p.canali.includes('instagram') && p.formato === 'post')
    out.push('Instagram vuole sempre un’immagine');
  for (const m of p.media) {
    const ok =
      IMAGE_TYPES.includes(m.tipo) ||
      (VIDEO_TYPES.includes(m.tipo) && (p.formato === 'reel' || p.formato === 'storia'));
    if (!ok && p.formato !== 'reel')
      out.push(`«${m.nome}»: servono immagini JPG o PNG${p.formato === 'storia' ? ', o un video MP4' : ''}`);
  }
  if (new Set(p.media.map((m) => m.driveFileId)).size !== n) out.push('lo stesso file compare due volte');
  // Instagram conta i caratteri come li vede chi legge, non le unità del testo
  if ([...caption].length > SOCIAL_CAPTION_MAX)
    out.push(`il testo supera i ${SOCIAL_CAPTION_MAX} caratteri di Instagram`);
  if ((caption.match(/(^|\s)#[^\s#]+/g) ?? []).length > SOCIAL_HASHTAG_MAX)
    out.push(`più di ${SOCIAL_HASHTAG_MAX} hashtag`);
  if (Number.isNaN(Date.parse(p.scheduledAt))) out.push('data e ora non valide');
  return out;
}

/** Il contenuto si può programmare da solo: ha gli account e l'utente con cui esce. */
export const socialPostIsAutomatic = (p: SocialPostPayload): boolean =>
  (p.account?.length ?? 0) > 0 && Boolean(p.utente) && Boolean(p.locationId);

/** Le chiamate a GoHighLevel di questo post, nell'ordine: un caricamento per file, poi il post programmato. */
export function socialPostCalls(
  p: SocialPostPayload,
): Array<{ operationId: string; params: Record<string, unknown> }> {
  const uploads = p.media.map((m) => ({
    operationId: GHL_UPLOAD_OPERATION,
    params: {
      body: { file: { fileName: m.nome, mimeType: m.tipo, base64: callFileRef(m.driveFileId) } },
    },
  }));
  const post = {
    operationId: GHL_POST_OPERATION,
    params: {
      body: {
        type: TYPE_OF[p.formato],
        accountIds: (p.account ?? []).map((a) => a.id),
        ...(p.formato === 'storia' ? {} : { summary: p.caption ?? '' }),
        media: p.media.map((m, i) => ({ url: callUploadRef(i + 1), type: m.tipo })),
        status: 'scheduled',
        scheduleDate: p.scheduledAt,
        userId: p.utente?.id ?? '',
      },
    },
  };
  return [...uploads, post];
}

const callsOf = (mcp: unknown): unknown[] => (Array.isArray(mcp) ? mcp : isObj(mcp) ? [mcp] : []);

/** La bozza porta una chiamata del pianificatore social. */
export function hasSocialPostCalls(payload: unknown): boolean {
  return (
    isObj(payload) &&
    callsOf(payload.mcp).some(
      (c) => isObj(c) && (c.operationId === GHL_POST_OPERATION || c.operationId === GHL_UPLOAD_OPERATION),
    )
  );
}

/** Lo stesso contenuto con le chiamate rifatte da ciò che mostra: dopo una modifica di testo o data. */
export function withSocialPostCalls<T>(payload: T): T {
  if (!isSocialPostPayload(payload)) return payload;
  const calls = socialPostCalls(payload);
  return { ...payload, mcp: calls.length === 1 ? calls[0] : calls };
}

/**
 * Perché le chiamate non sono quelle del post che si vede, o `null`. Con gli account del cliente si controlla anche che il
 * post esca solo da lì.
 */
export function socialPostCallIssue(
  payload: unknown,
  accounts?: ReadonlyArray<{ service: string; kind: string; externalId: string }>,
): string | null {
  if (!isSocialPostPayload(payload)) return 'la bozza non mostra il post che la chiamata programma';
  const issues = socialPostIssues(payload);
  if (issues.length > 0) return issues.join('; ');
  if (!socialPostIsAutomatic(payload)) return 'mancano gli account social o l’utente con cui programmare';
  const shown = payload.account ?? [];
  if (
    shown.length !== payload.canali.length ||
    !payload.canali.every((c) => shown.filter((a) => a.canale === c).length === 1)
  )
    return 'serve un account per ogni canale del post';
  if (accounts) {
    const linked = (kind: string, id: string) =>
      accounts.some((a) => a.service === 'ghl' && a.kind === kind && a.externalId === id);
    const wrong = shown.find((a) => !linked(a.canale, a.id));
    if (wrong) return `l’account «${wrong.nome}» non è agganciato al cliente`;
    if (!linked('user', payload.utente?.id ?? ''))
      return 'l’utente di GoHighLevel non è agganciato al cliente';
  }
  if (!jsonEqual(callsOf(payload.mcp), socialPostCalls(payload)))
    return 'le chiamate a GoHighLevel sono diverse dal post mostrato';
  return null;
}

/** Quanto deve mancare alla data del post quando si programma: i caricamenti prendono qualche minuto. */
export const SOCIAL_SCHEDULE_MARGIN_MS = 5 * 60_000;

export const socialPostIsLate = (p: Pick<SocialPostPayload, 'scheduledAt'>, now: Date): boolean =>
  Date.parse(p.scheduledAt) < now.getTime() + SOCIAL_SCHEDULE_MARGIN_MS;
