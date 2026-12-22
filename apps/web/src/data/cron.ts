/** Prossima esecuzione di un cron a 5 campi (minuto ora giorno-mese mese giorno-settimana), fuso Europe/Rome (UTC+1 in inverno). */
const OFFSET_MS = 3_600_000;

function parseField(f: string, min: number, max: number): Set<number> {
  const out = new Set<number>();
  for (const part of f.split(',')) {
    const [range = '*', stepRaw] = part.split('/');
    const step = stepRaw ? Number(stepRaw) : 1;
    let lo = min;
    let hi = max;
    if (range !== '*') {
      const [a, b] = range.split('-');
      lo = Number(a);
      hi = b != null ? Number(b) : stepRaw ? max : lo;
    }
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

export function nextCronRun(cron: string, from: Date): Date | null {
  const [mi, ho, dom, mo, dow] = cron.trim().split(/\s+/);
  if (!mi || !ho || !dom || !mo || !dow) return null;
  const mins = parseField(mi, 0, 59);
  const hours = parseField(ho, 0, 23);
  const doms = parseField(dom, 1, 31);
  const months = parseField(mo, 1, 12);
  const dows = parseField(dow, 0, 7);
  if (dows.has(7)) dows.add(0);
  const domStar = dom === '*';
  const dowStar = dow === '*';
  const start = new Date(Math.floor(from.getTime() / 60_000) * 60_000 + 60_000);
  for (let i = 0; i < 60 * 24 * 40; i++) {
    const t = new Date(start.getTime() + i * 60_000);
    const l = new Date(t.getTime() + OFFSET_MS);
    if (!mins.has(l.getUTCMinutes()) || !hours.has(l.getUTCHours()) || !months.has(l.getUTCMonth() + 1))
      continue;
    const domOk = doms.has(l.getUTCDate());
    const dowOk = dows.has(l.getUTCDay());
    const dayOk = domStar && dowStar ? true : domStar ? dowOk : dowStar ? domOk : domOk || dowOk;
    if (dayOk) return t;
  }
  return null;
}

/** Quante volte parte in una settimana, in media sulle prossime quattro (solo per i dati di prova). */
export function cronRunsPerWeek(cron: string, from: Date): number {
  const end = from.getTime() + 28 * 24 * 3_600_000;
  let n = 0;
  for (let at = nextCronRun(cron, from); at && at.getTime() <= end; at = nextCronRun(cron, at)) n += 1;
  return n / 4;
}
