/**
 * «Account social» nella scheda del cliente (decisione 563): cosa è collegato, cosa manca e cosa deve scegliere la
 * persona. Logica senza React; la ricerca e i permessi stanno nel database e sul computer di chi chiede.
 */
import {
  isSocialAccount,
  type LinkedSocial,
  linkedSocial,
  SOCIAL_ACCOUNT_KINDS,
  type SocialAccountKind,
  type SocialCandidate,
  type SocialDiscovery,
} from '@hq/core/browser';

export { isSocialAccount, type LinkedSocial, linkedSocial };

const MISSING: Record<SocialAccountKind, string> = {
  facebook: 'la pagina Facebook',
  instagram: 'l’account Instagram',
  user: 'l’utente dei post',
};
export const CHOICE_TITLE: Record<SocialAccountKind, string> = {
  facebook: 'Pagina Facebook',
  instagram: 'Account Instagram',
  user: 'Utente che programma i post',
};
export const CHANGE_LABEL: Record<SocialAccountKind, string> = {
  facebook: 'Cambia pagina Facebook',
  instagram: 'Cambia account Instagram',
  user: 'Cambia utente dei post',
};

/** Il pianificatore social di quella Location: lì si dà l'accesso a Instagram e Facebook, HQ non può farlo da sé. */
export const socialPlannerUrl = (locationId: string): string =>
  `https://app.gohighlevel.com/v2/location/${encodeURIComponent(locationId)}/marketing/social-planner`;

const list = (items: string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} e ${items.at(-1)}`;

/** Le righe sotto «Account social»: cosa c'è e cosa manca, con il colore della spia. */
export function socialSummary(linked: LinkedSocial): {
  light: 'green' | 'yellow' | 'grey';
  lines: string[];
} {
  const name = (k: SocialAccountKind) => linked[k]?.name ?? linked[k]?.externalId;
  const missing = SOCIAL_ACCOUNT_KINDS.filter((k) => !linked[k]);
  if (missing.length === SOCIAL_ACCOUNT_KINDS.length)
    return { light: 'grey', lines: ['Non collegati. I post approvati non si possono programmare.'] };
  const lines = [
    linked.facebook ? `Facebook: ${name('facebook')}` : null,
    linked.instagram ? `Instagram: ${name('instagram')}` : null,
    linked.user ? `Programma i post: ${name('user')}` : null,
    missing.length ? `Manca ${list(missing.map((k) => MISSING[k]))}.` : null,
  ].filter((x) => x !== null);
  return { light: missing.length ? 'yellow' : 'green', lines };
}

/** L'account agganciato si può usare ancora, per quanto ne sa l'ultima ricerca. */
function stillGood(d: SocialDiscovery, kind: SocialAccountKind, linked: LinkedSocial): boolean {
  // appena agganciato dalla ricerca, la scheda può non averlo ancora riletto
  const id = linked[kind]?.externalId ?? d[kind].linkedId;
  return id !== null && d[kind].candidates.some((c) => c.externalId === id && c.usable);
}

/** Cosa resta da dire dell'ultima ricerca, senza ripetere la stessa frase: solo ciò che non è a posto. */
export function socialNotes(d: SocialDiscovery, linked: LinkedSocial): string[] {
  return [...new Set(SOCIAL_ACCOUNT_KINDS.filter((k) => !stillGood(d, k, linked)).map((k) => d[k].message))];
}

export interface SocialChoice {
  kind: SocialAccountKind;
  candidates: SocialCandidate[];
  /** L'account in uso; null: la persona deve ancora scegliere. */
  current: string | null;
}

/** Le scelte da mostrare: dove manca un account, o dove se ne può usare un altro. */
export function socialChoices(d: SocialDiscovery, linked: LinkedSocial): SocialChoice[] {
  return SOCIAL_ACCOUNT_KINDS.flatMap((kind) => {
    const { candidates } = d[kind];
    const current = stillGood(d, kind, linked) ? (linked[kind]?.externalId ?? d[kind].linkedId) : null;
    return candidates.some((c) => c.usable && c.externalId !== current)
      ? [{ kind, candidates, current }]
      : [];
  });
}
