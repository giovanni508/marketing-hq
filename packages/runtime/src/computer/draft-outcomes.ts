import {
  type AgentOutputWriter,
  DEFAULT_TIME_ZONE,
  type Draft,
  type DriveLink,
  draftOutcomeMarkdown,
  type HqStore,
  type Id,
  type LoadedAgent,
  outputFolderFor,
} from '@hq/core';
import type { DraftOutcomeRepository } from '@hq/db';
import type { AgencyContext } from './computer.ts';

/** Chi scrive gli esiti delle bozze su Drive per UN'agenzia di questo computer. */
export interface DraftOutcomeSync {
  start(): void;
  stop(): void;
  /** Un giro: scrive gli esiti dovuti. Restituisce quanti scritti, saltati (niente Drive o cartella) e falliti. */
  sweep(): Promise<{ written: number; skipped: number; failed: number }>;
}

export interface DraftOutcomeSyncOptions {
  repo: Pick<DraftOutcomeRepository, 'toFile' | 'record'>;
  store: Pick<HqStore, 'clients' | 'workspaces'>;
  agency: Pick<AgencyContext, 'workspaceId' | 'workspaceName' | 'role' | 'bus' | 'drive'>;
  agents: { get(slug: string): Pick<LoadedAgent, 'manifest'> | undefined };
  /** Scrittore Drive dell'agenzia (lo stesso del runner: nome `AAAA-MM-GG_<agente>_<titolo>`, indice del cliente). */
  writer: AgentOutputWriter | null;
  /** Giro di controllo (default 60 s); in più, subito dopo un'approvazione o un rifiuto visti sul bus. */
  everyMs?: number;
  /** Dopo un errore di Drive la stessa bozza si riprova dopo questo tempo (default 15 minuti). */
  retryAfterMs?: number;
  now?: () => Date;
  onLog?: (line: string) => void;
}

/** La scheda della bozza tra i suoi link (scritta dal runner, decisione 447), altrimenti il primo file. */
export function draftSheetLink(draft: Pick<Draft, 'driveLinks'>): DriveLink | null {
  return draft.driveLinks.find((l) => /_Bozza – /.test(l.name)) ?? draft.driveLinks[0] ?? null;
}

/**
 * Esiti delle bozze su Drive (decisioni 448 e 450) sul computer di una persona, per un'agenzia: legge dal DB le bozze
 * decise da lei con l'esito ancora da scrivere (o, se è il Capo, quelle decise da altri da più di un'ora), scrive il
 * file «Esito – <titolo>» accanto alla scheda della bozza e registra il link. Senza Drive o senza cartella del cliente
 * salta e riprova al giro dopo: l'app intanto mostra «Esito non ancora su Drive». Il Viewer non decide: niente giri.
 */
export function createDraftOutcomeSync(o: DraftOutcomeSyncOptions): DraftOutcomeSync {
  const log = o.onLog ?? (() => {});
  const now = o.now ?? (() => new Date());
  const retryAfter = o.retryAfterMs ?? 15 * 60_000;
  const { workspaceId, workspaceName } = o.agency;
  /** Bozze da non riprovare prima di un certo momento (errore di Drive). */
  const waitUntil = new Map<Id, number>();
  /** File già scritti ma non ancora registrati (errore di rete sul DB): al giro dopo si registra lo stesso link. */
  const written = new Map<Id, DriveLink>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let off: (() => void) | null = null;
  let running: Promise<{ written: number; skipped: number; failed: number }> | null = null;
  let warnedNoDrive = false;

  const names = async (): Promise<Map<string, string>> => {
    const members = await o.store.workspaces.listMembers(workspaceId).catch(() => []);
    return new Map(members.map((m) => [m.userId, m.displayName]));
  };

  const rootOf = async (draft: Draft): Promise<string | null> => {
    if (!draft.clientId) return (await o.store.workspaces.getSettings(workspaceId)).driveRootFolderId ?? null;
    const folders = await o.store.clients.listDriveFolders(draft.clientId);
    return folders.find((f) => f.isRoot)?.driveFolderId ?? null;
  };

  const once = async () => {
    const result = { written: 0, skipped: 0, failed: 0 };
    const drafts = await o.repo.toFile(workspaceId, 20);
    if (drafts.length === 0) return result;
    if (!o.writer || !o.agency.drive) {
      if (!warnedNoDrive)
        log(`agenzia ${workspaceName}: ${drafts.length} esiti da scrivere, ma Drive non è collegato`);
      warnedNoDrive = true;
      result.skipped = drafts.length;
      return result;
    }
    warnedNoDrive = false;
    const people = await names();
    let timeZone: string = DEFAULT_TIME_ZONE;
    try {
      timeZone = (await o.store.workspaces.getSettings(workspaceId)).timezone;
    } catch {
      /* fuso di Roma */
    }
    for (const draft of drafts) {
      const t = now().getTime();
      if ((waitUntil.get(draft.id) ?? 0) > t) {
        result.skipped++;
        continue;
      }
      try {
        let link = written.get(draft.id) ?? null;
        if (!link) {
          const root = await rootOf(draft);
          if (!root) {
            result.skipped++;
            waitUntil.set(draft.id, t + retryAfter);
            continue;
          }
          const manifest = o.agents.get(draft.agentSlug)?.manifest;
          const sheet = draftSheetLink(draft);
          const clientName = draft.clientId
            ? ((await o.store.clients.get(draft.clientId))?.name ?? null)
            : null;
          link = await o.writer.write({
            workspaceId,
            clientId: draft.clientId,
            rootFolderId: root,
            agentSlug: draft.agentSlug,
            title: `Esito – ${draft.title.slice(0, 120)}`,
            content: draftOutcomeMarkdown({
              title: draft.title,
              status: draft.status,
              agentName: manifest?.name ?? draft.agentSlug,
              clientName,
              actionName: manifest?.actions.find((a) => a.id === draft.actionId)?.name ?? draft.actionId,
              deciderName: (draft.decidedBy && people.get(draft.decidedBy)) || 'una persona dell’agenzia',
              decidedAt: draft.decidedAt ?? now(),
              reason: draft.decisionReason,
              payload: draft.payload,
              originalPayload: draft.originalPayload,
              diff: draft.diff,
              sheet,
              timeZone,
            }),
            // accanto alla scheda della bozza (stessa cartella, anche se il mese è cambiato), altrimenti nella cartella
            // degli output dell'agente
            folder: sheet?.logicalPath || (manifest ? outputFolderFor(manifest, null) : '06_Report'),
            extension: 'md',
            runId: draft.runId,
            draftId: draft.id,
            date: now(),
            timeZone,
          });
          written.set(draft.id, link);
        }
        await o.repo.record(draft.id, link);
        written.delete(draft.id);
        waitUntil.delete(draft.id);
        result.written++;
      } catch (e) {
        result.failed++;
        waitUntil.set(draft.id, t + retryAfter);
        log(
          `agenzia ${workspaceName}: esito su Drive di «${draft.title}» non scritto: ${(e as Error).message}`,
        );
      }
    }
    if (result.written > 0) log(`agenzia ${workspaceName}: ${result.written} esiti scritti su Drive`);
    return result;
  };

  const sweep = () => {
    // un giro alla volta: l'avviso sul bus e il timer possono arrivare insieme
    running ??= once().finally(() => {
      running = null;
    });
    return running;
  };
  const safeSweep = () =>
    void sweep().catch((e: unknown) =>
      log(`agenzia ${workspaceName}: esiti su Drive: ${(e as Error).message}`),
    );

  return {
    sweep,
    start() {
      if (o.agency.role === 'viewer' || timer) return;
      safeSweep();
      timer = setInterval(safeSweep, o.everyMs ?? 60_000);
      timer.unref?.();
      // dopo una decisione, il trigger del DB ha già segnato l'esito come dovuto: si guarda subito (pochi secondi dopo)
      const soon = () => {
        const t = setTimeout(safeSweep, 3_000);
        t.unref?.();
      };
      const offs = [
        o.agency.bus.subscribe('draft.approved', soon),
        o.agency.bus.subscribe('draft.rejected', soon),
      ];
      off = () => {
        for (const f of offs) f();
      };
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      off?.();
      off = null;
    },
  };
}
