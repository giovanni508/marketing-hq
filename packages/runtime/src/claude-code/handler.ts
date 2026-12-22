/**
 * Il job `claude_code_session` (decisione 515): prepara la cartella, accende il ponte, apre la finestra e finisce. La
 * sessione resta aperta. Gli errori si riportano sulla sessione prima di saltare il job (`JobSkipped` lo chiude come
 * riuscito).
 */
import { join } from 'node:path';
import {
  ClaudeCodeJobPayload,
  type ClaudeCodeSession,
  isClaudeCodeOpen,
  type JobHandler,
  JobSkipped,
} from '@hq/core';
import type { ClaudeCodeRepository } from '@hq/db';
import type { ComputerHandlerFactory } from '../computer/handler-context.ts';
import { bridgeFiles } from './files.ts';
import { claudeCodeFolder, folderForApp, prepareClaudeCodeFolder, TEMPLATE_MISSING } from './folder.ts';
import { hideHome } from './redact.ts';
import { stopSquad } from './squad.ts';

export interface ClaudeCodeHandlerOptions {
  repo: () => Pick<ClaudeCodeRepository, 'get' | 'report'>;
  /** La cartella `hq-light` della copia installata (assente = non c'è). */
  template: string | undefined;
  /** `<base>` del ponte (vedi `claudeCodeBaseDir`). */
  baseDir: string;
  folderFor?: (slug: string) => string;
  open: (folder: string) => Promise<void>;
  /** Ferma una sessione di Claude Code aperta dallo script (per chiudere la squadra di prima). */
  stopSession: (claudeId: string) => Promise<void>;
  /** Quanto si aspetta la chiusura della squadra di prima (default 90 s). */
  closingTimeoutMs?: number;
  /** Attese tra un tentativo e l'altro per dire che la finestra è aperta (default 1, 2 e 4 secondi). */
  retryMs?: readonly number[];
  now?: () => number;
  log?: (line: string) => void;
}

export const OPENED_MESSAGE =
  'Finestra aperta sul computer. La prima volta rispondi lì alle domande di Claude Code.';
/** Tra l'inizio del lavoro e la finestra: se il computer si addormenta nel mezzo, al risveglio non si apre niente. */
const OPEN_WITHIN_MS = 150_000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** L'errore del disco detto in modo che la persona sappia cosa fare. */
export function readableError(e: unknown): string {
  const { code, message } = e as NodeJS.ErrnoException;
  if (code === 'ENOSPC') return 'il disco del computer è pieno. Libera un po’ di spazio e riprova.';
  if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY')
    return 'Windows non mi lascia scrivere nella cartella (un programma o l’antivirus la tiene occupata). Riprova tra poco.';
  return message;
}

export function claudeCodeFactory(o: ClaudeCodeHandlerOptions): ComputerHandlerFactory {
  return (ctx) => {
    const handler: JobHandler = async (job) => {
      const payload = ClaudeCodeJobPayload.safeParse(job.payload);
      if (!payload.success) throw new JobSkipped('job senza sessionId');
      const repo = o.repo();
      const row = await repo.get(payload.data.sessionId);
      if (
        !row ||
        row.workspaceId !== ctx.workspaceId ||
        row.requestedBy !== ctx.userId ||
        job.createdBy !== ctx.userId ||
        row.deviceId !== ctx.deviceId
      )
        throw new JobSkipped('sessione non di questo computer');
      if (!isClaudeCodeOpen(row.phase)) throw new JobSkipped(`sessione già ${row.phase}`);
      const reopening = row.phase === 'aperta';
      const now = o.now ?? Date.now;
      const startedAt = now();

      /** Riapertura non riuscita: la sessione resta aperta, con il motivo. Apertura non riuscita: errore. */
      const fail = async (message: string): Promise<never> => {
        await repo
          .report(row.id, {
            phase: reopening ? 'aperta' : 'errore',
            message: hideHome(message).slice(0, 400),
          })
          .catch((e: unknown) => o.log?.(`Claude Code: errore non riportato: ${(e as Error).message}`));
        throw new JobSkipped(message);
      };

      // prima di aprire qualsiasi cosa: il database rifiuta le richieste vecchie e dice se la persona ha chiuso
      let allowed: ClaudeCodeSession;
      try {
        allowed = await repo.report(row.id, { phase: 'apertura' });
      } catch (e) {
        return fail((e as Error).message);
      }
      if (!isClaudeCodeOpen(allowed.phase)) return { esito: allowed.phase };

      const files = bridgeFiles(join(o.baseDir, ctx.workspaceId));
      /**
       * Una sessione nuova non eredita la squadra di quella chiusa: lo script la crederebbe già aperta, e un attimo dopo
       * si chiuderebbe. Si aspetta che sia finita (anche se l'aveva aperta un'altra persona su questo computer).
       */
      const closePrevious = async () => {
        if (files.read()?.sessionId !== row.id) files.turnOff();
        if (files.started().length + files.stopping().length === 0) return;
        o.log?.('Claude Code: chiudo la squadra di prima');
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('sto ancora chiudendo gli agenti di prima. Riprova tra un minuto.')),
            o.closingTimeoutMs ?? 90_000,
          );
        });
        try {
          await Promise.race([stopSquad(files, o.stopSession, (l) => o.log?.(`Claude Code: ${l}`)), late]);
        } finally {
          clearTimeout(timer);
        }
      };
      let folder: string;
      let shownFolder: string;
      try {
        if (!reopening) await closePrevious();
        const agency = (await ctx.store.workspaces.listMine()).find((w) => w.id === ctx.workspaceId);
        if (!agency) throw new Error('agenzia non trovata tra le tue');
        folder = (o.folderFor ?? claudeCodeFolder)(agency.slug);
        shownFolder = folderForApp(agency.slug);
        if (!o.template) throw new Error(TEMPLATE_MISSING);
        prepareClaudeCodeFolder(o.template, folder, agency.role);
        // un ultimo sguardo prima della finestra: la persona può aver annullato, il computer può aver dormito
        const last = await repo.get(row.id);
        if (!last || !isClaudeCodeOpen(last.phase)) return { esito: last?.phase ?? 'annullata' };
        if (now() - startedAt > OPEN_WITHIN_MS)
          throw new Error('è passato troppo tempo dalla richiesta. Riprova dall’app.');
        // il ponte si accende prima della finestra: i primi eventi non si perdono
        files.turnOn({ sessionId: row.id, folder, userId: ctx.userId });
        await o.open(folder);
      } catch (e) {
        if (!reopening) files.turnOff(row.id);
        return fail(`Sul computer non riesco ad aprire Claude Code: ${readableError(e)}`);
      }
      // la finestra c'è già: se la rete manca proprio adesso si riprova, altrimenti la sessione risulterebbe in errore
      // e la squadra appena aperta si chiuderebbe
      const retries = [...(o.retryMs ?? [1000, 2000, 4000])];
      let opened: ClaudeCodeSession;
      for (;;) {
        try {
          opened = await repo.report(row.id, {
            phase: 'aperta',
            folder: shownFolder,
            message: OPENED_MESSAGE,
          });
          break;
        } catch (e) {
          const pause = retries.shift();
          if (pause === undefined) throw e;
          await wait(pause);
        }
      }
      o.log?.(`Claude Code aperto in ${folder}`);
      return { esito: reopening ? 'riaperta' : opened.phase };
    };
    return { claude_code_session: handler };
  };
}
