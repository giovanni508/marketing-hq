import { vi } from 'vitest';
import type {
  TelegramActionClaim,
  TelegramBotStoreFull,
  TelegramDeliveryResult,
  TelegramOrderCreateStatus,
  TelegramOrderProposal,
  TelegramOutboxItem,
  TelegramRenderReader,
  TelegramStatusMessage,
} from '../src/index.ts';

/** Stub in memoria delle letture e dello store del bot: i test del core non toccano DB, rete né Telegram. */

export const WS = '00000000-0000-4000-8000-000000000002';
export const CLIENT = '00000000-0000-4000-8000-0000000000c1';
export const USER = '00000000-0000-4000-8000-0000000000a1';
export const GROUP_ID = '22222222-2222-4222-8222-222222222222';
export const PROPOSAL_ID = '33333333-3333-4333-8333-333333333333';
export const STATUS_ID = '44444444-4444-4444-8444-444444444444';
export const DRAFT_ID = '55555555-5555-4555-8555-555555555555';
export const OUTBOX_ID = '66666666-6666-4666-8666-666666666666';
const T = '2026-12-19T10:00:00.000Z';

export const tokenOf = (n: number): string => n.toString(16).padStart(32, '0');

export function proposal(patch: Partial<TelegramOrderProposal> = {}): TelegramOrderProposal {
  return {
    id: PROPOSAL_ID,
    workspaceId: WS,
    clientId: CLIENT,
    groupId: GROUP_ID,
    chatId: -1001,
    messageThreadId: null,
    sourceMessageId: 10,
    source: 'text',
    requestedBy: USER,
    telegramUserId: 7001,
    text: 'prepara gli annunci di Natale',
    voiceDurationSeconds: null,
    voiceStoragePath: null,
    transcriptionJobId: null,
    status: 'pending',
    confirmedBy: null,
    jobId: null,
    failureReason: null,
    expiresAt: T,
    createdAt: T,
    updatedAt: T,
    ...patch,
  };
}

export function statusMessage(patch: Partial<TelegramStatusMessage> = {}): TelegramStatusMessage {
  return {
    id: STATUS_ID,
    workspaceId: WS,
    clientId: CLIENT,
    groupId: GROUP_ID,
    proposalId: PROPOSAL_ID,
    chatId: -1001,
    messageThreadId: null,
    telegramMessageId: 50,
    state: 'live',
    textHash: null,
    lastEditAt: null,
    liveUntil: T,
    finishedAt: null,
    createdAt: T,
    ...patch,
  };
}

export function item(
  patch: Partial<TelegramOutboxItem> & Pick<TelegramOutboxItem, 'intent'>,
): TelegramOutboxItem {
  return {
    id: OUTBOX_ID,
    workspaceId: WS,
    chatId: -1001,
    messageThreadId: null,
    method: 'send',
    targetMessageId: null,
    replyToMessageId: null,
    dedupeKey: null,
    coalesceKey: null,
    status: 'sending',
    attempts: 1,
    notBefore: T,
    leaseUntil: null,
    sentAt: null,
    telegramMessageId: null,
    error: null,
    createdAt: T,
    ...patch,
  };
}

/** Letture per comporre i testi, tutte sostituibili. */
export function stubReader(over: Partial<TelegramRenderReader> = {}): TelegramRenderReader {
  return {
    actionsOf: async () => [],
    proposal: async () => ({
      proposal: proposal(),
      clientName: 'Palestra Demo',
      requesterName: 'Giovanni',
      confirmerName: null,
    }),
    status: async () => ({
      status: statusMessage(),
      proposal: proposal({ status: 'launched' }),
      clientName: 'Palestra Demo',
      jobState: 'running' as const,
      runId: null,
      agents: [],
    }),
    draft: async () => ({
      draftId: DRAFT_ID,
      title: 'Annunci di Natale',
      agentSlug: 'tony-stark',
      heroName: 'Kai',
      clientName: 'Palestra Demo',
      requiresCapo: false,
      status: 'pending',
      decidedByName: null,
      decisionReason: null,
    }),
    chatMessage: async () => ({ authorName: 'Kai', kind: 'question', text: 'Quale sconto?', runId: null }),
    clientName: async () => 'Palestra Demo',
    personName: async () => 'Giovanni',
    ...over,
  };
}

/** Store del bot con ogni metodo come `vi.fn` (risposte di default "tutto vuoto"). */
export function stubStore(over: { views?: TelegramRenderReader } = {}) {
  const store = {
    updates: { record: vi.fn(async () => true) },
    contacts: { shouldHint: vi.fn(async () => true) },
    links: {
      consumeUserCode: vi.fn(async () => ({ status: 'invalid' as const, workspaceId: null, userId: null })),
      resolveSender: vi.fn(async () => ({
        groupId: GROUP_ID,
        workspaceId: WS,
        clientId: CLIENT,
        userId: USER,
        role: 'capo' as const,
        canOrder: true,
        canManage: true,
      })),
    },
    groups: {
      consumeGroupCode: vi.fn(async () => ({
        status: 'invalid' as const,
        groupId: null,
        clientId: null,
        workspaceId: null,
      })),
      unlinkChat: vi.fn(async () => ({ status: 'ok' as const, groupId: GROUP_ID })),
      migrateChat: vi.fn(async () => 1),
    },
    proposals: {
      create: vi.fn(
        async (): Promise<{ status: TelegramOrderCreateStatus; proposal: TelegramOrderProposal | null }> => ({
          status: 'ok',
          proposal: proposal(),
        }),
      ),
      startTranscription: vi.fn(async () => ({ status: 'ok' as const, jobId: null })),
      finishLaunch: vi.fn(async () => proposal({ status: 'launched' })),
      finishZenoEnable: vi.fn(async () => proposal({ status: 'pending' })),
      get: vi.fn(async () => proposal()),
    },
    actions: {
      claim: vi.fn(
        async (): Promise<TelegramActionClaim> => ({
          status: 'not_found',
          kind: null,
          workspaceId: null,
          userId: null,
          role: null,
          clientId: null,
          proposalId: null,
          draftId: null,
        }),
      ),
      claimReply: vi.fn(
        async (): Promise<TelegramActionClaim> => ({
          status: 'not_found',
          kind: null,
          workspaceId: null,
          userId: null,
          role: null,
          clientId: null,
          proposalId: null,
          draftId: null,
        }),
      ),
    },
    statusMessages: { get: vi.fn(async () => statusMessage()) },
    views: over.views ?? stubReader(),
    outbox: {
      enqueueNotice: vi.fn(async () => undefined),
      enqueueCallbackAnswer: vi.fn(async () => undefined),
      claim: vi.fn(async (): Promise<TelegramOutboxItem[]> => []),
      complete: vi.fn(
        async (_id: string, _r: TelegramDeliveryResult, _h?: string | null): Promise<void> => undefined,
      ),
    },
    sweep: vi.fn(async () => ({ expiredProposals: 0, finishedStatus: 0, recoveredLaunches: 0, deleted: 0 })),
  };
  return store satisfies TelegramBotStoreFull;
}
