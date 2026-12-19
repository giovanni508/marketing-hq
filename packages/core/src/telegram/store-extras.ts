import type { Id } from '../contracts/common.ts';
import type { TelegramBotStore } from '../contracts/ports.ts';
import type { TelegramId } from '../contracts/telegram.ts';

/**
 * Letture e scritture che il bot usa oltre alla porta `TelegramBotStore` (decisione 157): la porta non dice chi è
 * collegato fuori da un gruppo né quali audio restano nello Storage. Sono facoltative: senza, il bot risponde a un
 * account sconosciuto con il solo "aiuto" e l'audio si cancella comunque quando la proposta esce da `transcribing`
 * solo se il server resta in piedi (altrimenti lo toglie la pulizia dello Storage).
 */
export interface TelegramBotStoreExtras {
  /** Persona collegata a un account Telegram, in un workspace qualsiasi (chat privata con il bot). */
  linkLookup?: {
    find(telegramUserId: TelegramId): Promise<{ workspaceId: Id; userId: Id } | null>;
  };
  /** RPC `forget_telegram_update`: un update fallito a metà si può riprovare (Telegram lo rimanda). */
  updateRetry?: {
    forget(updateId: number): Promise<void>;
  };
  /** Audio dei vocali rimasti nello Storage da una proposta che non è più `transcribing`. */
  voiceCleanup?: {
    pending(limit?: number): Promise<Array<{ proposalId: Id; path: string }>>;
    done(proposalId: Id): Promise<void>;
  };
}

export type TelegramBotStoreFull = TelegramBotStore & TelegramBotStoreExtras;
