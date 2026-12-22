import type { HqStore, Id } from '@hq/core';
import type { MaterialsRefresher } from '../materials.ts';
import type { AgencyContext } from './computer.ts';

export interface MaterialsSweep {
  /** Clienti letti in questo giro. */
  read: number;
  /** File nuovi trovati (le prime letture non contano: sono cartelle che c'erano già). */
  added: number;
  /** Clienti saltati: senza cartelle, o letti da poco. */
  skipped: number;
  /** Clienti con le cartelle che non si leggono, con il motivo. */
  problems: Array<{ client: string; reason: string }>;
}

/** Il giro orario dei materiali dei clienti per UN'agenzia di questo computer. */
export interface MaterialsSync {
  start(): void;
  stop(): void;
  sweep(): Promise<MaterialsSweep>;
}

export interface MaterialsSyncOptions {
  /** Lo stesso della run (`LocalRuntime.materials`): una cartella letta da poco non si rilegge. */
  refresher: MaterialsRefresher;
  store: Pick<HqStore, 'clients'>;
  agency: Pick<AgencyContext, 'workspaceId' | 'workspaceName' | 'role' | 'drive'>;
  userId: Id;
  /** Ogni quanto (default un'ora). */
  everyMs?: number;
  /**
   * Attesa del primo giro. Default: tra 20 e 120 secondi, a caso, così due computer accesi insieme non leggono (e non
   * annunciano) gli stessi file nello stesso momento.
   */
  firstAfterMs?: number;
  onLog?: (line: string) => void;
}

/**
 * Tiene l'elenco dei materiali uguale a Drive (decisione 556): legge le cartelle dei clienti su cui la persona può operare,
 * uno alla volta, con il SUO account Google. Senza Drive collegato o con la sola lettura (Viewer) non fa niente.
 */
export function createMaterialsSync(o: MaterialsSyncOptions): MaterialsSync {
  const log = o.onLog ?? (() => {});
  const { workspaceId, workspaceName, role } = o.agency;
  let timers: Array<ReturnType<typeof setTimeout>> = [];
  let started = false;
  let halted = false;
  let running: Promise<MaterialsSweep> | null = null;
  let lastProblems = '';

  const once = async (): Promise<MaterialsSweep> => {
    const out: MaterialsSweep = { read: 0, added: 0, skipped: 0, problems: [] };
    // il Capo opera su tutti i clienti; gli altri solo su quelli assegnati (il DB rifiuterebbe comunque la scrittura)
    const clients = await o.store.clients.list(workspaceId, role === 'capo' ? {} : { assignedTo: o.userId });
    for (const c of clients) {
      if (halted) break;
      if (c.status !== 'active' && c.status !== 'onboarding') continue;
      const r = await o.refresher.refresh({ workspaceId, clientId: c.id });
      if (r.state === 'read') {
        out.read++;
        if (!r.firstRead) out.added += r.added;
      } else if (r.state === 'failed') out.problems.push({ client: c.name, reason: r.error });
      else if (r.state === 'unreachable')
        out.problems.push({ client: c.name, reason: 'il tuo account Google non apre la cartella' });
      else out.skipped++;
    }
    if (out.added > 0)
      log(
        `agenzia ${workspaceName}: ${out.added === 1 ? '1 nuovo materiale' : `${out.added} nuovi materiali`} dei clienti su Drive`,
      );
    // lo stesso problema non si ripete ogni ora
    const problems = out.problems.map((p) => `${p.client} (${p.reason})`).join('; ');
    if (problems && problems !== lastProblems)
      log(`agenzia ${workspaceName}: materiali su Drive non letti: ${problems}`);
    lastProblems = problems;
    return out;
  };

  const sweep = () => {
    running ??= once().finally(() => {
      running = null;
    });
    return running;
  };
  const safeSweep = () =>
    void sweep().catch((e: unknown) =>
      log(`agenzia ${workspaceName}: materiali su Drive non controllati: ${(e as Error).message}`),
    );

  return {
    sweep,
    start() {
      if (role === 'viewer' || !o.agency.drive || started) return;
      started = true;
      halted = false;
      const first = setTimeout(safeSweep, o.firstAfterMs ?? 20_000 + Math.random() * 100_000);
      const every = setInterval(safeSweep, o.everyMs ?? 60 * 60_000);
      timers = [first, every];
      for (const t of timers) t.unref?.();
    },
    stop() {
      started = false;
      halted = true;
      for (const t of timers) clearTimeout(t);
      timers = [];
    },
  };
}
