import type { ConnectorLight, ConnectorSpec } from '@hq/core/browser';
import type { McpServerEntry } from './mcp-list.ts';

/** Latenza oltre la quale un connettore funzionante diventa giallo ("lento"). */
export const SLOW_LATENCY_MS = 5000;

/** Account "dell'agenzia" atteso per un servizio (impostato dal Capo nel workspace). */
export interface ExpectedAccount {
  label: string;
  email?: string | undefined;
}

/** Esito della chiamata innocua di test (Victor Stone) o di un ping. */
export interface ProbeResult {
  ok: boolean;
  latencyMs: number | null;
  error?: string | undefined;
  /** Account o workspace a cui è collegato il servizio, se il test lo rivela. */
  account?: string | null | undefined;
}

export interface ConnectorObservation {
  /** Voce di `claude mcp list` per questo connettore (null = non presente). */
  server?: McpServerEntry | null | undefined;
  probe?: ProbeResult | null | undefined;
  /** Stato del Claude Code locale (connettore `claude`). */
  claude?: { installed: boolean; loggedIn: boolean; accountLabel?: string | null | undefined } | undefined;
  /** Stato dell'OAuth gestito dall'app (Google Drive). */
  appAuth?: 'connected' | 'needs_auth' | 'missing' | 'not_configured' | undefined;
  /** Account noto per altra via (es. email Google della persona). */
  account?: string | null | undefined;
}

export type LightReason =
  'ok' | 'missing' | 'needs_auth' | 'failed' | 'slow' | 'account_mismatch' | 'not_checked';

export interface EvaluatedLight {
  light: ConnectorLight;
  reason: LightReason;
  /** Frase per la UI. */
  detail: string;
  accountLabel: string | null;
  latencyMs: number | null;
  /** Se la spia impedisce di lanciare un agente che richiede questo connettore. */
  blocksRuns: boolean;
}

const norm = (s: string) => s.trim().toLowerCase();

/** L'account collegato coincide con quello atteso (per nome o per e-mail, senza badare alle maiuscole). */
export function accountMatches(actual: string, expected: ExpectedAccount): boolean {
  const a = norm(actual);
  return a === norm(expected.label) || (expected.email != null && a === norm(expected.email));
}

function result(
  light: ConnectorLight,
  reason: LightReason,
  detail: string,
  extra: { account?: string | null | undefined; latencyMs?: number | null | undefined } = {},
): EvaluatedLight {
  return {
    light,
    reason,
    detail,
    accountLabel: extra.account ?? null,
    latencyMs: extra.latencyMs ?? null,
    blocksRuns: light === 'grey' || light === 'red' || reason === 'needs_auth',
  };
}

export interface EvaluateOptions {
  expectedAccount?: ExpectedAccount | null | undefined;
  slowMs?: number | undefined;
}

/**
 * Spia di un connettore:
 * - verde: funziona;
 * - giallo: da riautenticare, lento, oppure (servizi dell'agenzia: oggi nessuno, decisione 410) account diverso da quello atteso;
 * - rosso: in errore;
 * - grigio: non collegato.
 */
export function evaluateConnector(
  spec: ConnectorSpec,
  obs: ConnectorObservation,
  options: EvaluateOptions = {},
): EvaluatedLight {
  const slowMs = options.slowMs ?? SLOW_LATENCY_MS;
  const probe = obs.probe ?? null;
  const latency = probe?.latencyMs ?? null;
  const account = probe?.account ?? obs.account ?? null;

  // Claude Code locale
  if (spec.id === 'claude') {
    if (!obs.claude?.installed) return result('grey', 'missing', 'Claude Code non è installato');
    if (!obs.claude.loggedIn)
      return result('red', 'needs_auth', 'Claude Code non è collegato a nessun account');
    return result('green', 'ok', 'Claude Code pronto', { account: obs.claude.accountLabel ?? account });
  }

  // Memoria HQ: non è un connettore di claude.ai (HQ avvia il suo server da sé), quindi non si cerca in `claude mcp list`:
  // conta la prova locale (il server si avvia e risponde a `initialize`)
  if (spec.id === 'hq-memory') {
    if (!probe) return result('grey', 'not_checked', 'Memoria HQ: non ancora controllata su questo computer');
    if (!probe.ok)
      return result('red', 'failed', `Memoria HQ: ${probe.error ?? 'il server locale non risponde'}`);
    return result('green', 'ok', 'Memoria HQ pronta: il server locale si avvia e risponde', {
      latencyMs: latency,
    });
  }

  // OAuth dell'app (Google Drive)
  if (obs.appAuth !== undefined) {
    if (obs.appAuth === 'not_configured')
      return result(
        'grey',
        'missing',
        "Il Capo deve configurare Google Drive dell'agenzia nella pagina Team",
      );
    if (obs.appAuth === 'missing') return result('grey', 'missing', 'Google Drive non è collegato');
    if (obs.appAuth === 'needs_auth')
      return result('yellow', 'needs_auth', 'Accesso a Google scaduto: collega di nuovo Drive', { account });
    if (probe && !probe.ok)
      return result('red', 'failed', probe.error ?? 'Drive non risponde', { account, latencyMs: latency });
    if (latency != null && latency > slowMs)
      return result('yellow', 'slow', `Drive risponde lentamente (${latency} ms)`, {
        account,
        latencyMs: latency,
      });
    return result('green', 'ok', 'Google Drive collegato', { account, latencyMs: latency });
  }

  // connettori dell'app senza MCP (Supabase): contano solo i controlli diretti
  if (!spec.mcp && !obs.server) {
    if (!probe) return result('grey', 'not_checked', 'Non ancora controllato');
    if (!probe.ok) return result('red', 'failed', probe.error ?? 'Non risponde', { latencyMs: latency });
    if (latency != null && latency > slowMs)
      return result('yellow', 'slow', `Risposta lenta (${latency} ms)`, { latencyMs: latency });
    return result('green', 'ok', 'Funziona', { latencyMs: latency });
  }

  // server MCP
  const server = obs.server;
  if (!server) return result('grey', 'missing', `${spec.name} non è collegato in Claude Code`);
  if (server.state === 'needs_auth')
    return result('yellow', 'needs_auth', `${spec.name}: accesso da rinnovare (${server.statusText})`, {
      account,
    });
  if (server.state === 'failed' || server.state === 'unknown')
    return result('red', 'failed', `${spec.name}: ${server.statusText || 'errore di connessione'}`, {
      account,
    });
  if (probe && !probe.ok)
    return result('red', 'failed', `${spec.name}: test fallito${probe.error ? ` (${probe.error})` : ''}`, {
      account,
      latencyMs: latency,
    });
  if (
    spec.ownership === 'agency' &&
    options.expectedAccount &&
    account &&
    !accountMatches(account, options.expectedAccount)
  )
    return result(
      'yellow',
      'account_mismatch',
      `${spec.name}: collegato l'account "${account}" invece di "${options.expectedAccount.label}" (crediti e tetto di spesa sono dell'agenzia)`,
      { account, latencyMs: latency },
    );
  if (latency != null && latency > slowMs)
    return result('yellow', 'slow', `${spec.name} risponde lentamente (${latency} ms)`, {
      account,
      latencyMs: latency,
    });
  const unverifiable =
    spec.ownership === 'agency' && options.expectedAccount && !account ? ' (account non verificabile)' : '';
  return result('green', 'ok', `${spec.name} funziona${unverifiable}`, { account, latencyMs: latency });
}
