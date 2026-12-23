import type { HeroTone } from '../catalog/agents.ts';

/**
 * Frasi pronte della chat (nessuna chiamata a un modello): una per evento, con il tono dell'eroe per i messaggi
 * scritti "dall'agente" e un tono neutro per quelli del sistema. I valori tra graffe si sostituiscono con `fill`.
 */

export type AgentPhraseKey =
  'started' | 'critique' | 'revision' | 'escalation' | 'draftReady' | 'done' | 'blocked' | 'handoff';

const AGENT: Record<AgentPhraseKey, Record<HeroTone, string>> = {
  started: {
    energico: 'Si parte! Mi metto su {task}{client}.',
    caloroso: 'Eccomi: mi prendo cura di {task}{client}.',
    ordinato: 'Inizio {task}{client}, un passo alla volta.',
    riflessivo: 'Comincio {task}{client}: prima guardo bene i dati.',
    tecnico: 'Avvio {task}{client}.',
    concreto: 'Al lavoro su {task}{client}.',
  },
  critique: {
    energico: 'Rileggo tutto con la rubrica: deve essere perfetto.',
    caloroso: 'Rileggo con calma, voglio che il tono sia quello giusto.',
    ordinato: 'Controllo la bozza punto per punto con la rubrica.',
    riflessivo: 'Mi fermo a rileggere con la rubrica.',
    tecnico: 'Verifica con la rubrica in corso.',
    concreto: 'Ricontrollo con la rubrica.',
  },
  revision: {
    energico: 'Non mi convince ancora: la rifaccio meglio (tentativo {attempt}).',
    caloroso: 'Sistemo qualche dettaglio e ci riprovo (tentativo {attempt}).',
    ordinato: 'Correggo i punti deboli e rifaccio (tentativo {attempt}).',
    riflessivo: 'Ci ripenso e miglioro la bozza (tentativo {attempt}).',
    tecnico: 'Revisione in corso (tentativo {attempt}).',
    concreto: 'Rifaccio i punti deboli (tentativo {attempt}).',
  },
  escalation: {
    energico: 'Chiamo i rinforzi: passo al modello più forte.',
    caloroso: 'Chiedo un secondo parere al modello più forte, per sicurezza.',
    ordinato: 'Passo al modello più forte per la revisione.',
    riflessivo: 'Serve uno sguardo più profondo: passo al modello più forte.',
    tecnico: 'Escalation al modello più forte.',
    concreto: 'Passo al modello più forte.',
  },
  draftReady: {
    energico: 'Fatto! Bozza pronta: «{title}». Aspetta l\u2019ok {approver} in Approvazioni.',
    caloroso: 'Ho preparato «{title}». Quando potete, serve l\u2019ok {approver} in Approvazioni.',
    ordinato: 'Bozza pronta: «{title}». In Approvazioni attende l\u2019ok {approver}.',
    riflessivo: 'Ecco la mia proposta: «{title}». Attende l\u2019ok {approver} in Approvazioni.',
    tecnico: 'Bozza «{title}» creata: attende l\u2019approvazione {approver}.',
    concreto: 'Pronta «{title}»: serve l\u2019ok {approver} in Approvazioni.',
  },
  done: {
    energico: 'Fatto, consegna chiusa!',
    caloroso: 'Ho finito, tutto in ordine.',
    ordinato: 'Consegna completata: trovate tutto nella run.',
    riflessivo: 'Ho finito: i dettagli sono nella run.',
    tecnico: 'Run completata.',
    concreto: 'Fatto.',
  },
  blocked: {
    energico: 'Mi devo fermare: manca qualcosa per andare avanti. Dettagli nella run.',
    caloroso: 'Mi sono fermato: mi manca qualcosa per fare un buon lavoro. Vi spiego nella run.',
    ordinato: 'Run ferma: manca un dato o un collegamento. Dettagli nella run.',
    riflessivo: 'Mi fermo: senza un pezzo mancante non posso continuare. Dettagli nella run.',
    tecnico: 'Run bloccata: requisito mancante. Dettagli nella run.',
    concreto: 'Bloccato: manca qualcosa. Dettagli nella run.',
  },
  handoff: {
    energico: 'Passo la palla a {next}: tocca a {task}.',
    caloroso: 'Lascio il lavoro nelle mani di {next} per {task}.',
    ordinato: 'Prossimo passo a {next}: {task}.',
    riflessivo: 'Ora tocca a {next}, con {task}.',
    tecnico: 'Passaggio a {next}: {task}.',
    concreto: 'A te {next}: {task}.',
  },
};

export type SystemPhraseKey =
  | 'queued'
  | 'claimed'
  | 'failed'
  | 'limit'
  | 'cancelled'
  | 'approved'
  | 'approvedEdited'
  | 'rejected'
  | 'executed'
  | 'executionFailed'
  | 'jobExpired'
  | 'jobExpiredConnectors';

const SYSTEM: Record<SystemPhraseKey, string> = {
  queued: '{hero} è in coda{client}: parte appena un computer con i collegamenti giusti è libero.',
  claimed: 'Un computer del team ha preso il lavoro di {hero}: parte subito.',
  failed: '{hero} si è fermato per un errore{error}. Dettagli nel Live della run.',
  limit: '{hero} si ferma: {error}. Poi il lavoro riparte da solo.',
  cancelled: '{who} ha fermato {hero} con Stop.',
  approved: '{who} ha approvato «{title}» di {hero}.',
  approvedEdited: '{who} ha approvato con modifiche «{title}» di {hero}.',
  rejected: '{who} ha rifiutato «{title}» di {hero}{reason}.',
  executed: 'Eseguita: «{title}» ({hero}).',
  executionFailed: 'Esecuzione non riuscita: «{title}» ({hero}). Dettagli nella bozza.',
  // job scaduto in coda (`expire_unclaimed_jobs`): nessun computer idoneo l'ha preso in tempo
  jobExpired:
    '{hero} non è partito{client}: nessun computer di una persona che può lavorare su questo cliente era acceso. {hint}, poi rilancia.',
  jobExpiredConnectors:
    '{hero} non è partito{client}: nessun computer con i collegamenti giusti lo ha preso. Accendi un computer con i connettori richiesti (di chi ha lanciato il lavoro, se è stato lanciato a mano), poi rilancia.',
};

/** Sostituisce `{chiave}` con i valori (le chiavi mancanti diventano stringa vuota). */
export function fill(template: string, vars: Record<string, string | number | null | undefined>): string {
  return template.replace(/\{(\w+)\}/g, (_m, k: string) => {
    const v = vars[k];
    return v === null || v === undefined ? '' : String(v);
  });
}

export function agentPhrase(
  tone: HeroTone,
  key: AgentPhraseKey,
  vars: Record<string, string | number | null | undefined> = {},
): string {
  return fill(AGENT[key][tone], vars);
}

export function systemPhrase(
  key: SystemPhraseKey,
  vars: Record<string, string | number | null | undefined> = {},
): string {
  return fill(SYSTEM[key], vars);
}

/** Nomi leggibili dei connettori per i messaggi di Victor Stone. */
const CONNECTOR_LABELS: Record<string, string> = {
  ghl: 'GoHighLevel',
  'meta-ads': 'Meta Ads',
  'google-drive': 'Google Drive',
  'google-business': 'Google Business',
  muapi: 'MuAPI',
  higgsfield: 'Higgsfield',
  elevenlabs: 'ElevenLabs',
  claude: 'Claude Code',
  // capacità del computer: come le conosce una persona
  media: 'MuAPI',
  browser: 'il browser degli agenti',
};

export function connectorLabel(id: string): string {
  return CONNECTOR_LABELS[id] ?? id;
}

/** Testo breve e senza a capo per i valori dentro una frase (titoli, motivi, errori). */
export function snippet(text: string, max: number): string {
  const one = text.replace(/\s+/g, ' ').trim();
  const chars = [...one];
  return chars.length > max
    ? `${chars
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`
    : one;
}
