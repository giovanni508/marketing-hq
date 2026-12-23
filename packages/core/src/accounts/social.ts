import {
  DiscoveryExternalId,
  type DiscoveryServiceStatus,
  SOCIAL_ACCOUNT_KINDS,
  SOCIAL_MAX_CANDIDATES,
  type SocialAccountKind,
  type SocialCandidate,
  type SocialDiscovery,
  type SocialKindResult,
} from '../contracts/account-discovery.ts';

/**
 * Account del pianificatore social di GoHighLevel e utente dei post (decisione 563). Nella Location già agganciata la
 * somiglianza non serve: se c'è una sola pagina attiva è quella. La scelta la fa questo codice, non Claude.
 */

/** Un account del pianificatore, dalla risposta di `get-account` già ridotta dalla guardia. */
export interface PlannerAccount {
  id: string;
  name: string;
  platform: string;
  type: string;
  expired: boolean;
}

/** Un utente che può lavorare nella Location, dalla risposta di `search-users` già ridotta. */
export interface LocationUser {
  id: string;
  name: string;
  role: 'admin' | 'user';
  /** `location`: la Location è tra le sue; `agency`: è un amministratore dell'agenzia e le vede tutte. */
  access: 'location' | 'agency';
}

/** Cosa ha letto la ricerca. `null`: quella lettura non è riuscita, e non vuol dire «nessuno». */
export interface RawSocialResult {
  status: DiscoveryServiceStatus;
  detail?: string | null;
  accounts: PlannerAccount[] | null;
  users: LocationUser[] | null;
  /** Chiamate negate dalla guardia (solo per il registro). */
  blocked?: number;
}

/** Gli account agganciati al cliente prima della ricerca, per tipo. */
export type LinkedSocial = Partial<Record<SocialAccountKind, { externalId: string; name: string | null }>>;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v.replace(/\p{Cc}+/gu, ' ').trim() : '');
const validId = (v: unknown): v is string => DiscoveryExternalId.safeParse(v).success;

/** Una lista vuota è vuota; una lista in cui non si capisce nulla è una lettura fallita (null). */
function listOf<T>(data: unknown, key: string, read: (o: Obj) => T | null): T[] | null {
  const list = isObj(data) ? data[key] : null;
  if (!Array.isArray(list)) return null;
  const out = list.filter(isObj).flatMap((o) => read(o) ?? []);
  return list.length > 0 && out.length === 0 ? null : out;
}

export function plannerAccounts(data: unknown): PlannerAccount[] | null {
  const all = listOf(data, 'accounts', (a) =>
    !validId(a.id) || !text(a.platform)
      ? null
      : {
          id: a.id,
          name: text(a.name).slice(0, 200) || 'Senza nome',
          platform: text(a.platform).toLowerCase(),
          type: text(a.type).toLowerCase(),
          expired: a.isExpired === true,
          deleted: a.deleted === true,
        },
  );
  return all ? all.filter((a) => !a.deleted).map(({ deleted: _, ...a }) => a) : null;
}

export function locationUsers(data: unknown): LocationUser[] | null {
  return listOf(data, 'users', (u) =>
    // senza `access` la risposta non è passata dalla guardia: potrebbe essere un utente di un altro cliente
    !validId(u.id) || (u.access !== 'location' && u.access !== 'agency')
      ? null
      : {
          id: u.id,
          name: text(u.name).slice(0, 200) || 'Utente senza nome',
          role: u.role === 'admin' ? 'admin' : 'user',
          access: u.access,
        },
  );
}

const RECONNECT = 'in GoHighLevel, Marketing, Pianificatore social, poi riprova';
const THING = {
  facebook: {
    one: 'la pagina Facebook',
    many: 'pagine Facebook',
    none: 'In questa Location non c’è una pagina Facebook. Collega la pagina',
    again: 'Ricollegala',
    linked: 'collegata',
    other: 'un’altra pagina',
    that: 'quella',
  },
  instagram: {
    one: 'l’account Instagram',
    many: 'account Instagram',
    none: 'In questa Location non c’è un account Instagram. Collega l’account',
    again: 'Ricollegalo',
    linked: 'collegato',
    other: 'un altro account',
    that: 'quello',
  },
} as const;

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Cosa dire quando la lettura non è riuscita: mai «non c'è nulla». */
function failedMessage(
  status: DiscoveryServiceStatus,
  detail: string | null | undefined,
  what: string,
): string {
  if (status === 'not_connected')
    return 'GoHighLevel non è collegato al tuo Claude: in claude.ai apri Impostazioni, Connettori, collegalo e riprova.';
  if (status === 'needs_auth')
    return 'GoHighLevel chiede di nuovo l’accesso: in claude.ai apri Impostazioni, Connettori, ricollegalo e riprova.';
  return `Non sono riuscito a leggere ${what}${detail ? `: ${detail.replace(/[.\s]+$/, '')}` : ''}. Riprova tra poco.`;
}

export interface SocialPick {
  result: SocialKindResult;
  /** L'account da agganciare da solo; null se è già agganciato, se deve scegliere la persona o se non c'è. */
  link: { externalId: string; name: string } | null;
}

function pickAccount(
  kind: 'facebook' | 'instagram',
  raw: RawSocialResult,
  current: LinkedSocial[SocialAccountKind],
): SocialPick {
  const t = THING[kind];
  if (raw.status !== 'ok' || !raw.accounts) {
    const status = raw.status === 'ok' ? 'error' : raw.status;
    const message = failedMessage(status, raw.detail, 'gli account social di GoHighLevel');
    return { result: { status, message, candidates: [], linkedId: null }, link: null };
  }
  // i gruppi e i profili di Facebook non si possono usare: solo le pagine
  const found = raw.accounts.filter(
    (a) => a.platform === kind && (kind === 'instagram' || a.type === 'page'),
  );
  const active = found.filter((a) => !a.expired);
  const candidates: SocialCandidate[] = [...active, ...found.filter((a) => a.expired)]
    .slice(0, SOCIAL_MAX_CANDIDATES)
    .map((a) => ({
      externalId: a.id,
      name: a.name,
      note: a.expired ? 'Accesso scaduto' : null,
      usable: !a.expired,
    }));
  const done = (message: string, linkedId: string | null, link: SocialPick['link'] = null): SocialPick => ({
    result: { status: 'ok', message, candidates, linkedId },
    link,
  });

  const kept = active.find((a) => a.id === current?.externalId);
  if (kept) return done(`${upper(t.one)} «${kept.name}» è già ${t.linked}.`, kept.id);
  const expiredCurrent = found.find((a) => a.id === current?.externalId);
  const only = active.length === 1 ? active[0] : undefined;
  // quella scelta prima è scaduta e ce n'è un'altra: cambiarla è una scelta della persona
  if (only && !expiredCurrent)
    return done(`Ho collegato ${t.one} «${only.name}».`, only.id, { externalId: only.id, name: only.name });
  if (active.length > 0)
    return done(
      expiredCurrent
        ? `L’accesso a «${expiredCurrent.name}» è scaduto. ${t.again} ${RECONNECT}, oppure scegli ${t.other}.`
        : `Ho trovato ${active.length} ${t.many}: scegli ${t.that} del cliente.`,
      null,
    );
  const expired = found[0];
  if (expired) return done(`L’accesso a «${expired.name}» è scaduto. ${t.again} ${RECONNECT}.`, null);
  return done(`${t.none} ${RECONNECT}.`, null);
}

const ROLE = (u: LocationUser): string =>
  u.role === 'admin' ? (u.access === 'agency' ? 'Amministratore dell’agenzia' : 'Amministratore') : 'Utente';
/** Prima chi amministra proprio questa Location, poi chi amministra l'agenzia, poi gli altri. */
const userRank = (u: LocationUser): number => (u.role !== 'admin' ? 2 : u.access === 'location' ? 0 : 1);

function pickUser(raw: RawSocialResult, current: LinkedSocial[SocialAccountKind]): SocialPick {
  if (raw.status !== 'ok' || !raw.users) {
    const status = raw.status === 'ok' ? 'error' : raw.status;
    const message = failedMessage(status, raw.users ? raw.detail : null, 'gli utenti di GoHighLevel');
    return { result: { status, message, candidates: [], linkedId: null }, link: null };
  }
  const users = [...new Map(raw.users.map((u) => [u.id, u])).values()].sort(
    (a, b) => userRank(a) - userRank(b) || a.name.localeCompare(b.name, 'it'),
  );
  const kept = users.find((u) => u.id === current?.externalId);
  const chosen = kept ?? users[0];
  // chi è agganciato resta in elenco anche quando gli utenti sono molti
  const shown = users.slice(0, SOCIAL_MAX_CANDIDATES);
  if (kept && !shown.includes(kept)) shown[shown.length - 1] = kept;
  const candidates = shown.map((u) => ({ externalId: u.id, name: u.name, note: ROLE(u), usable: true }));
  if (!chosen)
    return {
      result: {
        status: 'ok',
        message:
          'Nessun utente può lavorare in questa Location. Aggiungine uno in GoHighLevel, nelle impostazioni del team, poi riprova.',
        candidates,
        linkedId: null,
      },
      link: null,
    };
  return {
    result: {
      status: 'ok',
      message: `I post si programmano a nome di ${chosen.name}.`,
      candidates,
      linkedId: chosen.id,
    },
    link: kept ? null : { externalId: chosen.id, name: chosen.name },
  };
}

/** Dal grezzo alla scelta: cosa agganciare da solo e cosa lasciare alla persona. */
export function pickSocialAccounts(
  raw: RawSocialResult,
  current: LinkedSocial,
): Record<SocialAccountKind, SocialPick> {
  return {
    facebook: pickAccount('facebook', raw, current.facebook),
    instagram: pickAccount('instagram', raw, current.instagram),
    user: pickUser(raw, current.user),
  };
}

/** Il risultato da salvare, dopo aver agganciato: `failed` è il motivo di un aggancio non riuscito. */
export function socialDiscoveryOf(
  picks: Record<SocialAccountKind, SocialPick>,
  failed: Partial<Record<SocialAccountKind, string>> = {},
): SocialDiscovery {
  const one = (kind: SocialAccountKind): SocialKindResult => {
    const { result } = picks[kind];
    const why = failed[kind];
    return why ? { ...result, status: 'error', message: why.slice(0, 400), linkedId: null } : result;
  };
  return { facebook: one('facebook'), instagram: one('instagram'), user: one('user') };
}

/** Gli account social tra quelli del cliente. */
export function linkedSocial(
  accounts: ReadonlyArray<{ service: string; kind: string; externalId: string; label: string | null }>,
): LinkedSocial {
  const out: LinkedSocial = {};
  for (const a of accounts) {
    const kind = SOCIAL_ACCOUNT_KINDS.find((k) => a.service === 'ghl' && a.kind === k);
    if (kind) out[kind] = { externalId: a.externalId, name: a.label };
  }
  return out;
}

/**
 * Account di esempio per la simulazione e la demo: finti, e il nome lo dice. L'id viene dalla Location, così due clienti
 * hanno pagine diverse; l'utente è lo stesso per tutti, come succede in agenzia.
 */
export function sampleSocialResult(locationId: string): RawSocialResult {
  const tail = locationId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
  return {
    status: 'ok',
    accounts: [
      {
        id: `finto_fb_${tail}`,
        name: 'Pagina Facebook di prova (finta)',
        platform: 'facebook',
        type: 'page',
        expired: false,
      },
      {
        id: `finto_ig_${tail}`,
        name: 'Instagram di prova (finto)',
        platform: 'instagram',
        type: 'business',
        expired: false,
      },
    ],
    users: [
      { id: 'finto_utente_agenzia', name: 'Utente di prova (finto)', role: 'admin', access: 'location' },
      { id: 'finto_utente_due', name: 'Secondo utente di prova (finto)', role: 'user', access: 'location' },
    ],
  };
}
