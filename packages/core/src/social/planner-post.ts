/**
 * Un post come lo racconta il pianificatore social di GoHighLevel, e cosa vuol dire (decisione 569). Niente dipendenze: la
 * versione light copia questo file accanto alla sua guardia (decisione 570).
 */

/** Prima di questo tempo dalla data non si guarda: GoHighLevel e i social ci mettono qualche minuto. */
export const SOCIAL_CHECK_AFTER_MS = 15 * 60_000;
/** Un giorno dopo la data chi non è uscito non esce più, e chi non si è potuto controllare va chiesto a una persona. */
export const SOCIAL_CHECK_UNTIL_MS = 24 * 60 * 60_000;

/** Un post come lo descrive `get-post`, già ridotto dalla guardia. */
export interface PlannerPost {
  status: string;
  platform: string | null;
  publishedAt: string | null;
  url: string | null;
  error: string | null;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

function httpsUrl(v: unknown): string | null {
  const s = text(v);
  if (!s) return null;
  try {
    return new URL(s).protocol === 'https:' ? s : null;
  } catch {
    return null;
  }
}

/** Il post dentro la risposta (`results.post`, `post` o la risposta stessa); null se non dice a che punto è. */
export function plannerPost(data: unknown): PlannerPost | null {
  let v: unknown = data;
  for (const key of ['results', 'post']) if (isObj(v) && isObj(v[key])) v = v[key];
  if (!isObj(v)) return null;
  const status = text(v.status)?.toLowerCase();
  if (!status) return null;
  const at = text(v.publishedAt);
  return {
    status,
    platform: text(v.platform)?.toLowerCase() ?? null,
    publishedAt: at && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : null,
    url: [v.permalink, v.postUrl, v.postLink, v.link].map(httpsUrl).find((x) => x !== null) ?? null,
    error: text(v.error),
  };
}

export type SocialPostVerdict =
  | { outcome: 'published'; at: string | null; url: string | null; platform: string | null }
  | { outcome: 'failed'; reason: string }
  /** Non si sa ancora: si riguarda più tardi. */
  | { outcome: 'waiting' };

const LATE = 'Un giorno dopo la data GoHighLevel non lo ha ancora pubblicato';
const STUCK: Readonly<Record<string, string>> = {
  deleted: 'In GoHighLevel qualcuno lo ha eliminato',
  draft: `${LATE}: lì è rimasto in bozza`,
  in_review: `${LATE}: lì aspetta un’approvazione`,
  scheduled: `${LATE}: lì risulta ancora programmato`,
};

/** Cosa vuol dire quello stato, a quest'ora. */
export function socialPostVerdict(post: PlannerPost, scheduledAt: string, now: Date): SocialPostVerdict {
  if (post.status === 'published')
    return { outcome: 'published', at: post.publishedAt, url: post.url, platform: post.platform };
  if (post.status === 'failed')
    return {
      outcome: 'failed',
      reason: post.error
        ? `GoHighLevel risponde: ${post.error.slice(0, 300)}`
        : 'GoHighLevel non è riuscito a pubblicarlo e non dice perché',
    };
  const late = now.getTime() - Date.parse(scheduledAt) >= SOCIAL_CHECK_UNTIL_MS;
  if (post.status === 'deleted' || late)
    return { outcome: 'failed', reason: STUCK[post.status] ?? `${LATE} (stato «${post.status}»)` };
  return { outcome: 'waiting' };
}
