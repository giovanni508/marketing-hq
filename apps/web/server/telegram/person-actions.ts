import { TELEGRAM_ZENO_SLUG, type TelegramPersonActions } from '@hq/core';
import { DataError } from '../../src/data/types.ts';
import type { Runtime } from '../runtime.ts';
import { BackendService } from '../service.ts';
import { toDataError } from '../util.ts';

/**
 * Il bot agisce COME la persona collegata: stesso `BackendService` dell'app (sessione della persona, RLS, trigger,
 * controlli del core). Telegram non aggiunge poteri: i rifiuti dell'app tornano come testo per il gruppo.
 */
export function createPersonActions(rt: Runtime): TelegramPersonActions {
  const msg = (e: unknown): string => (e instanceof DataError ? e.message : toDataError(e).message);
  return {
    async orderToFury(userId, order) {
      try {
        return await new BackendService(rt, userId).orderForTelegram(order.workspaceId, order);
      } catch (e) {
        return { ok: false, reason: msg(e) };
      }
    },
    async decideDraft(userId, input) {
      try {
        await new BackendService(rt, userId).decideDraft(input.workspaceId, input.draftId, input.decision);
        return { ok: true };
      } catch (e) {
        return { ok: false, reason: msg(e) };
      }
    },
    async enableAgentForClient(userId, input) {
      // da Telegram si accende solo Zeno (decisione 204), qualunque cosa arrivi
      if (input.agentSlug !== TELEGRAM_ZENO_SLUG)
        return { ok: false, reason: 'Da Telegram si accende solo Zeno.' };
      try {
        return await new BackendService(rt, userId).enableZenoForTelegram(input.workspaceId, input.clientId);
      } catch (e) {
        return { ok: false, reason: msg(e) };
      }
    },
  };
}
