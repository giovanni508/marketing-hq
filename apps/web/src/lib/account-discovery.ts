/**
 * "Rileva account da GHL e Meta" (decisioni 390-397): logica del pulsante senza React. Dalla riga del DB
 * (`AccountDiscovery`) alla fase mostrata, i testi dell'indicatore, il confronto con gli account già agganciati e la
 * scelta della persona. Il DB e il computer decidono tutto il resto; qui solo la presentazione.
 */
import {
  type AccountDiscovery,
  DISCOVERY_ACCOUNT_KIND,
  DISCOVERY_QUEUE_HINT_SECONDS,
  type DiscoveryCandidate,
  type DiscoveryHintsInput,
  type DiscoveryKind,
  type DiscoveryPhase,
  type DiscoveryService,
  isDiscoveryActive,
  type MemberRole,
} from '@hq/core/browser';

/** Ogni quanto si chiede lo stato alla ricerca (polling leggero). */
export const DISCOVERY_POLL_MS = 1500;
/** Dopo quanti errori di rete di fila si smette di controllare. */
export const DISCOVERY_MAX_POLL_ERRORS = 4;

export const SERVICE_TITLE: Record<DiscoveryService, string> = {
  ghl: 'Location di GoHighLevel',
  meta: 'Account pubblicitario di Meta Ads',
};
export const SERVICE_NONE_LABEL: Record<DiscoveryService, string> = {
  ghl: 'Nessuna di queste Location',
  meta: 'Nessuno di questi account',
};

/** Solo il Capo e il Manager rilevano gli account (la RPC lo ricontrolla). */
export const canDetectAccounts = (role: MemberRole | null | undefined): boolean =>
  role === 'capo' || role === 'manager';

/** I passi dell'indicatore, nell'ordine, per ogni tipo di ricerca. */
export const DISCOVERY_STEPS: Record<
  DiscoveryKind,
  ReadonlyArray<{ phase: DiscoveryPhase; label: string }>
> = {
  account: [
    { phase: 'in_coda', label: 'In coda sul tuo computer' },
    { phase: 'cerco_ghl', label: 'Cerco in GoHighLevel' },
    { phase: 'cerco_meta', label: 'Cerco in Meta Ads' },
  ],
  social: [
    { phase: 'in_coda', label: 'In coda sul tuo computer' },
    { phase: 'cerco_social', label: 'Cerco in GoHighLevel' },
  ],
};

/** Frase dell'indicatore per la fase corrente. */
export function phaseText(phase: DiscoveryPhase): string {
  switch (phase) {
    case 'in_coda':
      return 'Aspetto che il tuo computer prenda la richiesta…';
    case 'cerco_ghl':
      return 'Cerco le Location in GoHighLevel…';
    case 'cerco_meta':
      return 'Cerco gli account pubblicitari in Meta Ads…';
    case 'cerco_social':
      return 'Cerco la pagina Facebook, Instagram e l’utente dei post…';
    case 'fatto':
      return 'Ricerca finita.';
    case 'errore':
      return 'La ricerca non è riuscita.';
    case 'annullato':
      return 'Ricerca annullata.';
  }
}

/** Posizione nei passi (0 coda, 1 GHL, 2 Meta); 3 = finita. */
export function stepIndex(phase: DiscoveryPhase): number {
  switch (phase) {
    case 'in_coda':
      return 0;
    case 'cerco_ghl':
    case 'cerco_social':
      return 1;
    case 'cerco_meta':
      return 2;
    default:
      return 3;
  }
}

/** Secondi trascorsi, in parole ("da 12 secondi", "da 1 minuto e 5 secondi"). */
export function elapsedText(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `da ${s} second${s === 1 ? 'o' : 'i'}`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `da ${m} minut${m === 1 ? 'o' : 'i'}${r ? ` e ${r} second${r === 1 ? 'o' : 'i'}` : ''}`;
}

/** Se resta in coda troppo a lungo: il computer di chi chiede probabilmente è spento (o non collegato). */
export function queueWarning(phase: DiscoveryPhase, elapsedMs: number): string | null {
  if (phase !== 'in_coda' || elapsedMs < DISCOVERY_QUEUE_HINT_SECONDS * 1000) return null;
  return 'Il tuo computer HQ non ha ancora preso la richiesta: probabilmente è spento. Accendilo e controlla l’icona di HQ vicino all’orologio (se non c’è, rifai «Collega Claude»): la ricerca parte da sola.';
}

export const matchPercent = (score: number): number => Math.round(Math.max(0, Math.min(1, score)) * 100);

export function matchLabel(score: number): 'alta' | 'media' | 'bassa' {
  return score >= 0.8 ? 'alta' : score >= 0.5 ? 'media' : 'bassa';
}

/** Indizi dal modulo o dalla scheda; null se manca il nome (senza non si può cercare). */
export function hintsFor(v: { name: string; website?: string | null }): DiscoveryHintsInput | null {
  const name = v.name.trim();
  if (!name) return null;
  const site = v.website?.trim() ?? '';
  let website: string | null = null;
  if (/^https?:\/\/\S+$/.test(site) && site.length <= 300)
    try {
      new URL(site);
      website = site;
    } catch {
      website = null;
    }
  return { name: name.slice(0, 120), website, keywords: [] };
}

/** Cosa mostra il pulsante per una riga del DB. */
export type DiscoveryView =
  | { kind: 'idle' }
  | { kind: 'running'; discovery: AccountDiscovery }
  | { kind: 'done'; discovery: AccountDiscovery }
  | { kind: 'failed'; message: string };

export function viewOf(d: AccountDiscovery | null): DiscoveryView {
  if (!d || d.phase === 'annullato') return { kind: 'idle' };
  if (isDiscoveryActive(d.phase)) return { kind: 'running', discovery: d };
  if (d.phase === 'errore')
    return { kind: 'failed', message: d.error ?? 'La ricerca non è riuscita. Riprova tra poco.' };
  return { kind: 'done', discovery: d };
}

/** Scelta della persona per servizio: `undefined` = non ancora scelto, `null` = "nessuno", altrimenti l'ID. */
export type Picks = Partial<Record<DiscoveryService, string | null>>;

export const candidateOf = (
  d: AccountDiscovery,
  service: DiscoveryService,
  id: string | null | undefined,
): DiscoveryCandidate | null =>
  id ? ((d[service]?.candidates ?? []).find((c) => c.externalId === id) ?? null) : null;

/** Account già agganciati al cliente (scheda): stesso servizio e tipo, ID uguale senza maiuscole. */
export function isLinked(
  linked: ReadonlyArray<{ service: string; kind: string; externalId: string }>,
  service: DiscoveryService,
  externalId: string,
): boolean {
  const k = DISCOVERY_ACCOUNT_KIND[service];
  return linked.some(
    (a) =>
      a.service === k.service && a.kind === k.kind && a.externalId.toLowerCase() === externalId.toLowerCase(),
  );
}

/** Il cliente ha già una Location GHL: ne vale una sola, quindi "Collega" non serve per GHL. */
export const hasGhlLocation = (linked: ReadonlyArray<{ service: string; kind: string }>): boolean =>
  linked.some((a) => a.service === 'ghl' && a.kind === 'location');

const LOCATION_FIRST = 'Prima collega la Location GoHighLevel di questo cliente.';

/** Errore di un "Collega": il messaggio leggibile del server, senza dire di chi è la risorsa. */
export function explainLinkError(message: string): string {
  if (/già collegat/i.test(message)) return message.replace(/\.?$/, '.');
  if (/ha già una Location/i.test(message))
    return 'Questo cliente ha già una Location GoHighLevel collegata.';
  if (/prima collega la Location/i.test(message)) return LOCATION_FIRST;
  if (/solo il Capo o il Manager|permesso negato|row-level/i.test(message))
    return 'Il tuo ruolo non permette di collegare account a questo cliente.';
  return message || 'Non sono riuscito a collegare l’account. Riprova.';
}

/** Errore di partenza di una ricerca (RPC rifiutata): testo per la persona. */
export function explainStartError(message: string): string {
  if (/solo il Capo o un Manager/i.test(message)) return 'Solo il Capo o un Manager rileva gli account.';
  if (/cliente che segui|permesso negato/i.test(message))
    return 'Puoi rilevare gli account solo dei clienti che segui.';
  if (/nome del cliente|almeno il nome/i.test(message)) return 'Scrivi prima il nome del cliente.';
  if (/sito non valido/i.test(message)) return 'Il sito deve iniziare con https://';
  if (/prima collega la Location/i.test(message)) return LOCATION_FIRST;
  return message || 'Non sono riuscito ad avviare la ricerca. Riprova.';
}
