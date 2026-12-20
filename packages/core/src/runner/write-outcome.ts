import type { GuardLogEntry } from '../guard/policy.ts';
import type { ToolResultVerdict } from './tool-result.ts';

/** Connettori le cui scritture accettano la chiave di idempotenza (id della bozza): un nuovo tentativo non duplica. */
export const IDEMPOTENT_CONNECTORS: readonly string[] = ['ghl'];

/** Il servizio dell'azione riconosce un nuovo tentativo con la stessa chiave? Senza connettore noto: no (si fallisce chiusi). */
export function connectorIsIdempotent(connector: string | null | undefined): boolean {
  return connector != null && IDEMPOTENT_CONNECTORS.includes(connector);
}

export interface WriteAssessment {
  /** Prova di esecuzione: autorizzata dalla guardia, riuscita nel testo del risultato, input eseguito identico. */
  proven: boolean;
  /** La guardia ha autorizzato una chiamata di scrittura. */
  authorized: boolean;
  /**
   * Esito ignoto con un servizio senza idempotenza: l'azione potrebbe essere avvenuta e un nuovo tentativo la
   * duplicherebbe. La bozza va in "da verificare" (solo il Capo la chiude).
   */
  unverified: boolean;
  toolUseId: string | null;
  /** Spiegazione per l'esito e per chi deve verificare. */
  note: string | null;
}

/**
 * Valuta la chiamata di scrittura della run:
 * - provata: log della guardia con `allow` + risultato senza errori (anche nel testo) + `post_tool_use` con
 *   l'input eseguito identico a quello autorizzato;
 * - rifiutata in modo certo (errore definito, anteprima, conferma richiesta): non è avvenuta, si può ritentare;
 * - ignota (nessun risultato per Stop/timeout/crash, errore ambiguo, input eseguito diverso o non verificabile):
 *   "da verificare" se il servizio non ha idempotenza; con idempotenza si ritenta con la stessa chiave.
 *   Un input eseguito diverso da quello autorizzato (un altro hook lo ha modificato) è da verificare sempre.
 */
export function assessWrite(input: {
  log: readonly GuardLogEntry[];
  verdicts: ReadonlyMap<string, ToolResultVerdict>;
  idempotent: boolean;
}): WriteAssessment {
  const authorized = input.log.filter(
    (e) => e.event === 'pre_tool_use' && e.decision === 'allow' && e.kind === 'write' && e.toolUseId,
  );
  const first = authorized[0];
  if (!first?.toolUseId)
    return { proven: false, authorized: false, unverified: false, toolUseId: null, note: null };
  const id = first.toolUseId;
  const verdict = input.verdicts.get(id);
  const post = input.log.find((e) => e.event === 'post_tool_use' && e.toolUseId === id);
  const base = { authorized: true, toolUseId: id };
  const unknown = (note: string, always = false): WriteAssessment => ({
    ...base,
    proven: false,
    unverified: always || !input.idempotent,
    note,
  });

  if (post && post.matches === false)
    return unknown(
      `l'input eseguito è diverso da quello autorizzato dalla guardia (${post.reason ?? 'altro hook?'}): l'azione eseguita potrebbe non essere quella approvata`,
      true,
    );
  if (!verdict)
    return unknown(
      "la chiamata di scrittura era autorizzata ma non c'è nessun risultato (run interrotta, timeout o crash): non si sa se l'azione sia avvenuta",
    );
  if (verdict.kind === 'not_executed')
    return { ...base, proven: false, unverified: false, note: `non eseguita: ${verdict.reason}` };
  if (verdict.kind === 'error') {
    if (verdict.definite)
      return { ...base, proven: false, unverified: false, note: `rifiutata dal servizio: ${verdict.reason}` };
    return unknown(`errore non definitivo (${verdict.reason}): il servizio potrebbe aver eseguito l'azione`);
  }
  if (!post)
    return unknown(
      "risultato positivo ma nessuna conferma dell'input eseguito (hook PostToolUse non registrato): non verificabile",
    );
  return { ...base, proven: true, unverified: false, note: null };
}

/**
 * Esito di una bozza eseguita nel browser (decisione 261): provata solo se TUTTI i passi del piano sono stati ammessi
 * dalla guardia e sono riusciti. Con passi con effetti (tutto tranne `open`) già avvenuti o dall'esito ignoto, un
 * piano interrotto (pagina diversa, errore, Stop) è "da verificare": nessun nuovo tentativo automatico. Se si è
 * fermato prima di qualunque effetto, non è stata eseguita e si può ritentare.
 */
export function assessBrowserPlan(input: {
  log: readonly GuardLogEntry[];
  verdicts: ReadonlyMap<string, ToolResultVerdict>;
  /** Tipi dei passi del piano, nell'ordine. */
  stepKinds: readonly string[];
}): WriteAssessment {
  const allowed = input.log.filter(
    (e) =>
      e.event === 'pre_tool_use' &&
      e.decision === 'allow' &&
      e.browserStep !== undefined &&
      e.toolUseId !== undefined,
  );
  const done = new Map<number, 'ok' | 'error' | 'unknown'>();
  for (const e of allowed) {
    const v = input.verdicts.get(e.toolUseId as string);
    done.set(
      e.browserStep as number,
      !v ? 'unknown' : v.kind === 'ok' ? 'ok' : v.kind === 'error' ? 'error' : 'error',
    );
  }
  const total = input.stepKinds.length;
  const okCount = [...done.values()].filter((v) => v === 'ok').length;
  const first = allowed[0]?.toolUseId ?? null;
  const base = { authorized: allowed.length > 0, toolUseId: first };
  if (okCount === total && total > 0) return { ...base, proven: true, unverified: false, note: null };
  const effectful = [...done.entries()].filter(([i, v]) => input.stepKinds[i] !== 'open' && v !== 'error');
  const stop = input.log.find(
    (e) =>
      e.event === 'pre_tool_use' && e.decision === 'deny' && /pagina diversa dal piano/.test(e.reason ?? ''),
  );
  const progress = `${okCount} passi su ${total} riusciti${stop ? `, poi ${stop.reason}` : ''}`;
  if (effectful.length > 0)
    return {
      ...base,
      proven: false,
      unverified: true,
      note: `il piano nel browser si è interrotto con passi con effetti già eseguiti o dall'esito ignoto (${progress}): controlla sul sito cosa è avvenuto`,
    };
  return {
    ...base,
    proven: false,
    unverified: false,
    note: `non eseguita: nessun passo con effetti (${progress})`,
  };
}
