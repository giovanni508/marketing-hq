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
import {
  applyEntry,
  type BridgeEntry,
  type BridgeState,
  emptyState,
  type ListedSession,
  nextAgents,
  slugOfType,
  statesEntry,
} from './events.ts';
import { bridgeFiles, readJson, writeJson } from './files.ts';
import { stopSquad } from './squad.ts';

export interface ClaudeCodeBridge {
  start(): void;
  stop(): void;
  /** Un giro. Restituisce gli eventi mandati e se la sessione è stata chiusa qui. */
  sweep(): Promise<{ sent: number; closed: boolean }>;
}

export interface ClaudeCodeBridgeOptions {
  repo: Pick<ClaudeCodeRepository, 'get' | 'appendEvents' | 'report' | 'lastSeq' | 'listOpenOnDevice'>;
  agency: { workspaceId: Id; workspaceName: string; deviceId: Id; role: MemberRole };
  /** Chi è entrato in HQ Lab su questo computer: si inoltra solo una sessione sua. */
  userId: Id;
  /** `<base>/<workspaceId>`. */
  dir: string;
  /** La cartella dell'agenzia, calcolata sul computer (mai quella scritta nel database). */
  folder: () => Promise<string>;
  stopSession: (claudeId: string) => Promise<void>;
  /** Le sessioni di Claude Code di questo computer: quando il servizio riparte dicono quali agenti girano davvero. */
  listSessions?: () => Promise<ListedSession[]>;
  everyMs?: number;
  /** Senza eventi, ogni quanto guardare se la persona ha chiuso dalla web (default 3 s, sempre meno se tutto è fermo). */
  checkEveryMs?: number;
  /** Dopo un errore si riprova dopo questo tempo (default 5 s, il doppio a ogni errore di fila fino a un minuto). */
  retryAfterMs?: number;
  now?: () => Date;
  onLog?: (line: string) => void;
}

const MINUTE = 60_000;
/** Per quanto tempo una sessione non leggibile resta in sospeso prima di spegnere il ponte. */
const UNREADABLE_MS = 10 * MINUTE;
/** Testo massimo di un lotto: 100 risposte lunghe insieme sarebbero una richiesta troppo grande. */
const BATCH_TEXT_MAX = 200_000;

/** Il database rifiuta il dato (classe 22 e 23 di Postgres): riprovare non serve. */
const isRejected = (e: unknown): boolean =>
  /^2[23]/.test(String((e as { code?: unknown } | null)?.code ?? ''));

export function createClaudeCodeBridge(o: ClaudeCodeBridgeOptions): ClaudeCodeBridge {
  const files = bridgeFiles(o.dir);
  const now = () => (o.now ?? (() => new Date()))().getTime();
  const checkEvery = o.checkEveryMs ?? 3000;
  const retryAfter = o.retryAfterMs ?? 5000;
  const log = (line: string) => o.onLog?.(`agenzia ${o.agency.workspaceName}: Claude Code: ${line}`);
  let timer: ReturnType<typeof setInterval> | null = null;
  let running: Promise<{ sent: number; closed: boolean }> | null = null;
  let recovered = false;
  let current = '';
  let activeAt = Number.NEGATIVE_INFINITY;
  let lastCheck = Number.NEGATIVE_INFINITY;
  let missingSince: number | null = null;
  let failures = 0;
  let failedAt = 0;
  let lastError = '';
  let standby = false;

  const shutDown = async (sessionId: string) => {
    files.turnOff(sessionId);
    await stopSquad(files, o.stopSession, log);
    files.forget(sessionId);
    log('sessione chiusa, ponte spento');
  };

  /** Dopo un riavvio: finisce una chiusura rimasta a metà e riaccende il ponte di una sessione ancora aperta. */
  const recover = async () => {
    if (files.stopping().length > 0) await stopSquad(files, o.stopSession, log, { includeStarted: false });
    if (files.read()) return;
    const rows = await o.repo.listOpenOnDevice(o.agency.workspaceId, o.agency.deviceId);
    const open = rows.find((r) => r.phase === 'aperta' && r.requestedBy === o.userId);
    if (open) {
      files.turnOn({ sessionId: open.id, folder: await o.folder(), userId: o.userId });
      return;
    }
    // sospesa perché era entrata un'altra persona, e intanto chiusa dalla web
    const held = files.suspended();
    if (held?.userId !== o.userId) return;
    const row = await o.repo.get(held.sessionId);
    if (!row || isClaudeCodeOpen(row.phase)) return;
    await shutDown(held.sessionId);
    files.forgetSuspended();
  };

  /**
   * Se il computer si è spento nessun hook ha detto che le sessioni si sono fermate, e in HQ Lab un agente resterebbe
   * «al lavoro» per sempre. Quando il servizio riparte si legge l'elenco di Claude Code, una volta: gli stati veri si
   * mettono in coda con gli eventi, così valgono dopo quelli di prima. Se non si legge restano gli stati che c'erano.
   */
  const realign = async () => {
    const bridge = files.read();
    if (!o.listSessions || !bridge || (bridge.userId !== undefined && bridge.userId !== o.userId)) return;
    const saved = readJson<BridgeState>(files.stateFile(bridge.sessionId));
    const known = new Map(Object.entries(saved?.sessions ?? {}));
    for (const [id, type] of files.startedTypes()) {
      const slug = slugOfType(type);
      if (slug) known.set(id, slug);
    }
    if (known.size === 0) return;
    const at = now();
    try {
      const list = await o.listSessions();
      files.write(bridge.sessionId, at, statesEntry(list, known, new Date(at).toISOString()));
    } catch (e) {
      log(`stati degli agenti non riallineati: ${(e as Error).message}`);
    }
  };

  /**
   * Con tutto fermo si guarda sempre meno spesso: una sessione resta aperta per giorni, e una lettura ogni 3 secondi
   * sarebbero 40 MB al giorno di traffico per persona.
   */
  const checkAfter = (t: number): number => {
    const idle = t - activeAt;
    if (idle >= 0 && idle < 2 * MINUTE) return checkEvery;
    return Math.max(checkEvery, idle >= 0 && idle < 30 * MINUTE ? 15_000 : MINUTE);
  };

  /** Riporta gli stati, se la sessione è già «aperta» (prima restano nello stato e si riportano al giro dopo). */
  const reportStates = async (row: ClaudeCodeSession, state: BridgeState) => {
    if (row.phase !== 'aperta') return;
    const agents = nextAgents(row.agents, state);
    const changed = agents.some((a, i) => a.state !== row.agents[i]?.state);
    if (changed || state.message)
      await o.repo.report(row.id, { phase: 'aperta', agents, message: state.message ?? row.message });
    state.changes = {};
    state.message = null;
  };

  /**
   * Manda un lotto. Un evento che il database rifiuta per com'è fatto terrebbe fermi per sempre tutti quelli dopo: in
   * quel caso si manda uno alla volta e si scarta solo lui. null = nessuno accettato.
   */
  const send = async (id: string, batch: ClaudeCodeEventInput[]): Promise<ClaudeCodeSession | null> => {
    try {
      return await o.repo.appendEvents(id, batch);
    } catch (e) {
      if (!isRejected(e)) throw e;
      if (batch.length === 1) {
        log(`evento ${batch[0]?.seq} scartato: ${(e as Error).message}`);
        return null;
      }
    }
    let row: ClaudeCodeSession | null = null;
    for (const event of batch) row = (await send(id, [event])) ?? row;
    return row;
  };

  const once = async () => {
    const result = { sent: 0, closed: false };
    if (!recovered) {
      await recover();
      recovered = true;
      await realign();
    }
    const bridge = files.read();
    if (!bridge) return result;
    if (bridge.userId !== undefined && bridge.userId !== o.userId) {
      files.suspend();
      log('la sessione aperta qui è di un’altra persona: ponte sospeso, le sue finestre restano aperte');
      return result;
    }
    const id = bridge.sessionId;
    const t = now();
    if (!files.claim(t)) {
      if (!standby) log('HQ Lab è acceso due volte su questo computer: gli eventi li manda l’altro');
      standby = true;
      return result;
    }
    standby = false;
    if (id !== current) {
      current = id;
      activeAt = t;
      lastCheck = Number.NEGATIVE_INFINITY;
      missingSince = null;
    }
    for (const other of files.sessions()) if (other !== id) files.forget(other);
    const waiting = files.events(id).length > 0;
    if (waiting) activeAt = t;
    // l'orologio può andare indietro: in quel caso si controlla subito
    if (!waiting && t >= lastCheck && t - lastCheck < checkAfter(t)) return result;
    let row = await o.repo.get(id);
    lastCheck = t;
    // nel frattempo può essersi aperta una sessione nuova: quella di prima non si tocca più
    if (files.read()?.sessionId !== id) return result;
    if (!row) {
      // non si legge: cancellata, oppure l'accesso a HQ Lab si sta rinnovando. Nel dubbio non si chiude niente
      missingSince ??= t;
      if (t < missingSince || t - missingSince < UNREADABLE_MS) return result;
      files.suspend();
      log('la sessione non si legge più: ponte spento, le finestre restano aperte');
      return result;
    }
    missingSince = null;
    if (row.requestedBy !== o.userId || (row.deviceId !== null && row.deviceId !== o.agency.deviceId)) {
      files.suspend();
      log('la sessione aperta qui non è di questa persona o di questo computer: ponte sospeso');
      return result;
    }
    if (!isClaudeCodeOpen(row.phase)) {
      await shutDown(id);
      return { ...result, closed: true };
    }

    const stateFile = files.stateFile(id);
    const saved = readJson<BridgeState>(stateFile);
    const state: BridgeState = { ...emptyState(saved?.nextSeq ?? (await o.repo.lastSeq(id)) + 1), ...saved };
    for (let round = 0; round < 10; round++) {
      const names: string[] = [];
      const batch: ClaudeCodeEventInput[] = [];
      let size = 0;
      for (const name of files.events(id).slice(0, CLAUDE_CODE_BATCH_MAX)) {
        if (size > BATCH_TEXT_MAX) break;
        names.push(name);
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
        size += event.text.length;
      }
      if (names.length === 0) break;
      // i numeri si salvano prima di mandare: dopo un riavvio lo stesso evento ha lo stesso numero
      writeJson(stateFile, state);
      if (batch.length > 0) {
        row = (await send(id, batch)) ?? row;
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
    const wait = Math.min(retryAfter * 2 ** (failures - 1), Math.max(MINUTE, retryAfter));
    if (failures > 0 && t >= failedAt && t - failedAt < wait) return;
    void sweep().then(
      () => {
        failures = 0;
        lastError = '';
      },
      (e: unknown) => {
        failures = Math.min(failures + 1, 10);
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
      if (timer) return;
      if (o.agency.role === 'viewer') {
        // chi guarda soltanto non inoltra niente: l'hook non deve continuare a scrivere file che nessuno legge
        files.turnOff();
        return;
      }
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
