const eurFmt = new Intl.NumberFormat('it-IT', {
  style: 'currency',
  currency: 'EUR',
  useGrouping: 'always',
});
const eurFmt0 = new Intl.NumberFormat('it-IT', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 0,
  useGrouping: 'always',
});
// `useGrouping`: in italiano le migliaia a quattro cifre uscirebbero senza punto («1234 €»)
export const eur = (n: number) => (Math.abs(n) >= 100 ? eurFmt0 : eurFmt).format(n);
export const num = (n: number, d = 0) =>
  new Intl.NumberFormat('it-IT', { maximumFractionDigits: d, minimumFractionDigits: d }).format(n);

export function relTime(iso: string, now: Date): string {
  const s = Math.round((now.getTime() - new Date(iso).getTime()) / 1000);
  const abs = Math.abs(s);
  const sign = s < 0 ? 'tra ' : '';
  const suffix = s < 0 ? '' : ' fa';
  // un lavoro appena partito può avere l'ora un soffio avanti rispetto all'orologio della pagina: è adesso, non dopo
  if (abs < 45) return 'adesso';
  const m = Math.round(abs / 60);
  if (m < 60) return `${sign}${m} min${suffix}`;
  const h = Math.round(abs / 3600);
  if (h < 24) return `${sign}${h} ${h === 1 ? 'ora' : 'ore'}${suffix}`;
  const d = Math.round(abs / 86400);
  return `${sign}${d} ${d === 1 ? 'giorno' : 'giorni'}${suffix}`;
}

const dtFmt = new Intl.DateTimeFormat('it-IT', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Rome',
});
export const dateTime = (iso: string) => dtFmt.format(new Date(iso));
const dFmt = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', timeZone: 'Europe/Rome' });
export const dateShort = (iso: string) => dFmt.format(new Date(iso));
const tFmt = new Intl.DateTimeFormat('it-IT', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  timeZone: 'Europe/Rome',
});
export const timeOnly = (iso: string) => tFmt.format(new Date(iso));

export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${s % 60 ? `${s % 60} s` : ''}`.trim();
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

export const ROLE_LABEL = {
  capo: 'Capo',
  manager: 'Manager',
  operatore: 'Operatore',
  viewer: 'Viewer',
} as const;
export const ROLE_HELP = {
  capo: 'Tutto: approva spese e pubblicazioni',
  manager: 'Clienti assegnati: approva le bozze non di spesa',
  operatore: 'Lancia agenti e prepara bozze',
  viewer: 'Sola lettura',
} as const;
export const CLIENT_STATUS_LABEL = {
  onboarding: 'In onboarding',
  active: 'Attivo',
  paused: 'In pausa',
  archived: 'Archiviato',
} as const;
export const LEVEL_LABEL = {
  read: 'Lettura',
  draft: 'Bozza',
  action: 'Azione reale',
  spend: 'Spesa',
} as const;
export const TIER_LABEL = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku' } as const;
export const PHASE_LABEL = {
  draft: 'Bozza',
  critique: 'Autocritica',
  escalation: 'Escalation',
  light: 'Compiti leggeri',
} as const;
export const SCOPE_LABEL = { team: 'Team', sector: 'Settore', client: 'Cliente', agent: 'Agente' } as const;
