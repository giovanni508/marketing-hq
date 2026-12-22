/**
 * Il servizio del ponte per UN'agenzia (decisione 518, modello `draft-outcomes.ts`): ogni secondo legge i file scritti
 * dagli hook, manda i lotti e cancella un file solo dopo la conferma. Regge riavvii (stato sul disco), rete assente
 * (i file restano), reinvii (stesso numero) e l'orologio che va indietro. Quando la persona chiude dalla web spegne il
 * ponte e ferma solo le sessioni aperte dallo script.
 */
import { rmSync } from 'node:fs';
import {
  CLAUDE_CODE_BATCH_MAX,
  ClaudeCodeEventInput,
  type ClaudeCodeSession,
  type Id,
  isClaudeCodeOpen,
  type MemberRole,
} from '@hq/core';
import type { ClaudeCodeRepository } from '@hq/db';
import { applyEntry, type BridgeEntry, type BridgeState, emptyState, nextAgents } from './events.ts';
import { bridgeFiles, readJson, writeJson } from './files.ts';

export interface ClaudeCodeBridge {
  start(): void;
  stop(): void;
  /** Un giro. Restituisce gli eventi mandati e se la sessione è stata chiusa qui. */
  sweep(): Promise<{ sent: number; closed: boolean }>;
}

export interface ClaudeCodeBridgeOptions {
  repo: Pick<ClaudeCodeRepository, 'get' | 'appendEvents' | 'report' | 'lastSeq' | 'listOpenOnDevice'>;
  agency: { workspaceId: Id; workspaceName: string; deviceId: Id; role: MemberRole };
  /** `<base>/<workspaceId>`. */
  dir: string;
  /** La cartella dell'agenzia, calcolata sul computer (mai quella scritta nel database). */
  folder: () => Promise<string>;
  stopSession: (claudeId: string) => Promise<void>;
  everyMs?: number;
  /** Senza eventi, ogni quanto guardare se la persona ha chiuso dalla web (default 3 s). */
  checkEveryMs?: number;
  /** Dopo un errore si riprova dopo questo tempo (default 5 s). */
  retryAfterMs?: number;
  now?: () => Date;
  onLog?: (line: string) => void;
}

export function createClaudeCodeBridge(o: ClaudeCodeBridgeOptions): ClaudeCodeBridge {
  const files = bridgeFiles(o.dir);
  const now = () => (o.now ?? (() => new Date()))().getTime();
  const checkEvery = o.checkEveryMs ?? 3000;
  const retryAfter = o.retryAfterMs ?? 5000;
  const log = (line: string) => o.onLog?.(`agenzia ${o.agency.workspaceName}: Claude Code: ${line}`);
  let timer: ReturnType<typeof setInterval> | null = null;
  let running: Promise<{ sent: number; closed: boolean }> | null = null;
  let recovered = false;
  let lastCheck = Number.NEGATIVE_INFINITY;
  let failedAt: number | null = null;
  let lastError = '';

  const stopStarted = async () => {
    for (const id of files.started()) {
      try {
        await o.stopSession(id);
      } catch (e) {
        log(`sessione ${id} non fermata: ${(e as Error).message}`);
      }
      files.forgetStarted(id);
    }
  };

  const shutDown = async (sessionId: string) => {
    files.turnOff(sessionId);
    await stopStarted();
    files.forget(sessionId);
    log('sessione chiusa, ponte spento');
  };

  /** Dopo un riavvio: il ponte di una sessione ancora aperta si riaccende, quello di una finita si ripulisce. */
  const recover = async () => {
    const rows = await o.repo.listOpenOnDevice(o.agency.workspaceId, o.agency.deviceId);
    if (files.read()) return;
    const open = rows.find((r) => r.phase === 'aperta');
    if (open) files.turnOn({ sessionId: open.id, folder: await o.folder() });
    else if (rows.length === 0) await stopStarted();
  };

  /** Riporta gli stati, se la sessione è già «aperta» (prima restano nello stato e si riportano al giro dopo). */
  const reportStates = async (row: ClaudeCodeSession, state: BridgeState) => {
    if (row.phase !== 'aperta') return;
    const agents = nextAgents(row.agents, state);
    const changed = agents.some((a, i) => a.state !== row.agents[i]?.state);
    if (changed || state.message)
      await o.repo.report(row.id, { phase: 'aperta', agents, message: state.message ?? row.message });
    state.changes = {};
    state.squad = null;
    state.message = null;
  };

  const once = async () => {
    const result = { sent: 0, closed: false };
    if (!recovered) {
      await recover();
      recovered = true;
    }
    const bridge = files.read();
    if (!bridge) return result;
    const id = bridge.sessionId;
    for (const other of files.sessions()) if (other !== id) files.forget(other);
    const t = now();
    // l'orologio può andare indietro: in quel caso si controlla subito
    if (files.events(id).length === 0 && t >= lastCheck && t - lastCheck < checkEvery) return result;
    let row = await o.repo.get(id);
    lastCheck = t;
    // nel frattempo può essersi aperta una sessione nuova: quella di prima non si tocca più
    if (files.read()?.sessionId !== id) return result;
    if (!row || !isClaudeCodeOpen(row.phase)) {
      await shutDown(id);
      return { ...result, closed: true };
    }

    const stateFile = files.stateFile(id);
    const state = readJson<BridgeState>(stateFile) ?? emptyState((await o.repo.lastSeq(id)) + 1);
    for (let round = 0; round < 10; round++) {
      const names = files.events(id).slice(0, CLAUDE_CODE_BATCH_MAX);
      if (names.length === 0) break;
      const batch: ClaudeCodeEventInput[] = [];
      for (const name of names) {
        const entry = readJson<BridgeEntry>(files.eventPath(id, name));
        if (!entry || typeof entry.evento !== 'string') continue;
        const event = applyEntry(state, entry, name);
        if (!event) continue;
        const seq = state.pending[name] ?? state.nextSeq;
        // un solo evento non valido farebbe rifiutare tutto il lotto: si controlla prima
        const valid = ClaudeCodeEventInput.safeParse({ ...event, seq });
        if (!valid.success) continue;
        if (state.pending[name] === undefined) {
          state.pending[name] = seq;
          state.nextSeq++;
        }
        batch.push(valid.data);
      }
      // i numeri si salvano prima di mandare: dopo un riavvio lo stesso evento ha lo stesso numero
      writeJson(stateFile, state);
      if (batch.length > 0) {
        row = await o.repo.appendEvents(id, batch);
        if (!isClaudeCodeOpen(row.phase)) {
          await shutDown(id);
          return { sent: result.sent, closed: true };
        }
        result.sent += batch.length;
      }
      for (const name of names) {
        rmSync(files.eventPath(id, name), { force: true });
        delete state.pending[name];
      }
      writeJson(stateFile, state);
    }
    await reportStates(row, state);
    writeJson(stateFile, state);
    return result;
  };

  const sweep = () => {
    running ??= once().finally(() => {
      running = null;
    });
    return running;
  };

  const tick = () => {
    const t = now();
    if (failedAt !== null && t >= failedAt && t - failedAt < retryAfter) return;
    void sweep().then(
      () => {
        failedAt = null;
        lastError = '';
      },
      (e: unknown) => {
        failedAt = now();
        const message = (e as Error).message;
        // senza rete l'errore si ripete a ogni giro: nel registro una volta sola
        if (message !== lastError) log(message);
        lastError = message;
      },
    );
  };

  return {
    sweep,
    start() {
      if (o.agency.role === 'viewer' || timer) return;
      tick();
      timer = setInterval(tick, o.everyMs ?? 1000);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
