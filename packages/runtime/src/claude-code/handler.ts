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
import { claudeCodeFolder, prepareClaudeCodeFolder, TEMPLATE_MISSING } from './folder.ts';

export interface ClaudeCodeHandlerOptions {
  repo: () => Pick<ClaudeCodeRepository, 'get' | 'report'>;
  /** La cartella `hq-light` della copia installata (assente = non c'è). */
  template: string | undefined;
  /** `<base>` del ponte (vedi `claudeCodeBaseDir`). */
  baseDir: string;
  folderFor?: (slug: string) => string;
  open: (folder: string) => Promise<void>;
  log?: (line: string) => void;
}

export const OPENED_MESSAGE =
  'Finestra aperta sul computer. La prima volta rispondi lì alle domande di Claude Code.';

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

      /** Riapertura non riuscita: la sessione resta aperta, con il motivo. Apertura non riuscita: errore. */
      const fail = async (message: string): Promise<never> => {
        await repo
          .report(row.id, { phase: reopening ? 'aperta' : 'errore', message: message.slice(0, 400) })
          .catch((e: unknown) => o.log?.(`Claude Code: errore non riportato: ${(e as Error).message}`));
        throw new JobSkipped(message);
      };

      // prima di aprire qualsiasi cosa: il database rifiuta le richieste vecchie e dice se la persona ha chiuso
      let now: ClaudeCodeSession;
      try {
        now = await repo.report(row.id, { phase: 'apertura' });
      } catch (e) {
        return fail((e as Error).message);
      }
      if (!isClaudeCodeOpen(now.phase)) return { esito: now.phase };

      const files = bridgeFiles(join(o.baseDir, ctx.workspaceId));
      let folder: string;
      try {
        const slug = (await ctx.store.workspaces.listMine()).find((w) => w.id === ctx.workspaceId)?.slug;
        if (!slug) throw new Error('agenzia non trovata tra le tue');
        folder = (o.folderFor ?? claudeCodeFolder)(slug);
        if (!o.template) throw new Error(TEMPLATE_MISSING);
        prepareClaudeCodeFolder(o.template, folder);
        // il ponte si accende prima della finestra: i primi eventi non si perdono
        files.turnOn({ sessionId: row.id, folder });
        await o.open(folder);
      } catch (e) {
        if (!reopening) files.turnOff(row.id);
        return fail(`Sul computer non riesco ad aprire Claude Code: ${(e as Error).message}`);
      }
      const opened = await repo.report(row.id, { phase: 'aperta', folder, message: OPENED_MESSAGE });
      o.log?.(`Claude Code aperto in ${folder}`);
      return { esito: reopening ? 'riaperta' : opened.phase };
    };
    return { claude_code_session: handler };
  };
}
