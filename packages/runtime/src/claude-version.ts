import { claudeVersion, type ExecFn } from '@hq/connectors/node';

/**
 * Versione minima di Claude Code per le run di HQ Lab: la guardia delle azioni usa `onFailure: "block"` negli hook
 * (se lo script non parte o scade la chiamata è bloccata), disponibile dalla 2.1.295. Con una versione più vecchia
 * l'hook fallito lascerebbe passare la chiamata.
 */
export const MIN_CLAUDE_VERSION = '2.1.295';

export class ClaudeVersionError extends Error {
  readonly kind: 'not_installed' | 'too_old' | 'unreadable';
  constructor(kind: ClaudeVersionError['kind'], message: string) {
    super(message);
    this.name = 'ClaudeVersionError';
    this.kind = kind;
  }
}

/** Confronto numerico di versioni `x.y.z` (-1, 0, 1). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Estrae `2.1.332` da "2.1.332 (Claude Code)". */
export function parseClaudeVersion(output: string): string | null {
  return /(\d+\.\d+\.\d+)/.exec(output)?.[1] ?? null;
}

/**
 * Controlla che Claude Code sia installato e almeno alla versione minima. Il risultato resta in cache pochi secondi
 * (una run lancia più fasi, ma il controllo è uno solo per lancio). Messaggi chiari, in italiano, per la Caverna.
 */
export function claudeVersionCheck(
  options: { exec?: ExecFn; min?: string; cacheMs?: number; now?: () => number } = {},
): () => Promise<string> {
  const min = options.min ?? MIN_CLAUDE_VERSION;
  const cacheMs = options.cacheMs ?? 30_000;
  const now = options.now ?? Date.now;
  let cached: { at: number; version: string } | null = null;
  return async () => {
    if (cached && now() - cached.at < cacheMs) return cached.version;
    const raw = await claudeVersion(options.exec);
    if (raw === null)
      throw new ClaudeVersionError(
        'not_installed',
        'Claude Code non è installato (o non risponde): installalo e fai il login, poi rilancia',
      );
    const version = parseClaudeVersion(raw);
    if (!version)
      throw new ClaudeVersionError('unreadable', `versione di Claude Code non riconosciuta ("${raw}")`);
    if (compareVersions(version, min) < 0)
      throw new ClaudeVersionError(
        'too_old',
        `Claude Code ${version} è troppo vecchio: HQ Lab richiede almeno la ${min} (la guardia delle azioni blocca la chiamata se l'hook fallisce solo da quella versione). Aggiorna con "claude update" e rilancia`,
      );
    cached = { at: now(), version };
    return version;
  };
}
