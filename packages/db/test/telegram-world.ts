import {
  createTranscriptionHandler,
  encodeFakeVoice,
  type FakeChatRef,
  type FakeSender,
  FakeTelegramApi,
  FakeVoiceTranscriber,
  JobQueue,
  MemoryVoiceAudioStore,
  TelegramBot,
  type TelegramPersonActions,
  UpdateFactory,
  Worker,
} from '@hq/core';
import { PgGateway } from '../src/store/pg-gateway.ts';
import { PgliteDataStore } from '../src/store/pglite-store.ts';
import { createTelegramBotStore, createTelegramRepository } from '../src/store/telegram.ts';
import { createTestDb, type TestDb } from '../src/testing/index.ts';
import { CLIENT, U, WS } from './helpers.ts';

/** Mondo di prova del bot: PGlite con il seed demo, API e audio finti, azioni "come la persona" sul DB. */

export const SP = WS.salesProcess;
export const GROUP: FakeChatRef = { id: -1001000000001, type: 'supergroup', title: 'Palestra Demo · HQ' };
export const OTHER_GROUP: FakeChatRef = { id: -1001000000002, type: 'supergroup', title: 'Altro gruppo' };
export const FORUM: FakeChatRef = { id: -1001000000003, type: 'supergroup', title: 'Forum', isForum: true };
export const PEOPLE = {
  giovanni: { id: 7001, firstName: 'Giovanni', username: 'giovanni_tg' },
  socio: { id: 7002, firstName: 'Socio' },
  operatore: { id: 7003, firstName: 'Operatore' },
  ospite: { id: 7004, firstName: 'Ospite' },
  estraneo: { id: 7999, firstName: 'Estraneo' },
} satisfies Record<string, FakeSender>;
export const DEVICE_OPERATORE = '373f7256-8e94-4bf3-8728-c629073ef53a';
export const DEVICE_SOCIO = '46196f7d-31c6-4871-8937-7e2cb01bdb48';

const privateChat = (p: FakeSender): FakeChatRef => ({ id: p.id, type: 'private' });
export const privateWith = privateChat;

export interface World {
  db: TestDb;
  api: FakeTelegramApi;
  audio: MemoryVoiceAudioStore;
  transcriber: FakeVoiceTranscriber;
  updates: UpdateFactory;
  bot: TelegramBot;
  botStore: ReturnType<typeof createTelegramBotStore>;
  /** Ordini lanciati "come la persona" (chi, cliente, testo, chiave). */
  launches: Array<{ userId: string; clientId: string; text: string; dedupeKey: string; jobId: string }>;
  /** Decisioni sulle bozze fatte "come la persona". */
  decisions: Array<{ userId: string; draftId: string; action: string; reason?: string }>;
  /** Accensioni di Zeno fatte "come la persona" (riuscite o rifiutate dalle RLS). */
  enables: Array<{ userId: string; clientId: string; ok: boolean }>;
  /** D'ora in poi l'accensione "come la persona" è rifiutata con questo motivo (null = di nuovo normale). */
  refuseEnable(reason: string | null): void;
  repoFor(userId: string): ReturnType<typeof createTelegramRepository>;
  /** Collega una persona al suo account finto (codice dall'app → `/start <codice>` in privato). */
  linkPerson(userId: string, who: FakeSender): Promise<void>;
  /** Lega il gruppo al cliente pilota (codice dal Capo → `/collega <codice>`). */
  linkGroup(chat?: FakeChatRef, by?: { userId: string; who: FakeSender }): Promise<void>;
  /** Un giro completo della coda. */
  drain(times?: number): Promise<void>;
  /** Fa trascrivere i job di trascrizione al computer dell'operatore (capacità `transcriber`). */
  transcribeAll(): Promise<number>;
  /** Il computer dell'operatore dichiara `transcriber` ed è visto adesso. */
  enableTranscriber(): Promise<void>;
  voice(
    who: FakeSender,
    transcript: string,
    options?: { chat?: FakeChatRef; seconds?: number; threadId?: number },
  ): Promise<number>;
  tokens(kind: string, proposalId?: string): Promise<string[]>;
  close(): Promise<void>;
}

export async function createWorld(
  options: {
    appUrl?: string | null;
    /** Come `AgentLauncher`: con Zeno spento per il cliente l'ordine è rifiutato (`agent_off_for_client`). */
    zenoCheck?: boolean;
  } = {},
): Promise<World> {
  const db = await createTestDb();
  const api = new FakeTelegramApi({ botUsername: 'HqLabSimBot' });
  const audio = new MemoryVoiceAudioStore();
  const transcriber = new FakeVoiceTranscriber();
  const updates = new UpdateFactory({ messageIds: (chat) => api.allocateMessageId(chat) });
  const botStore = createTelegramBotStore(new PgGateway(db, null));
  const launches: World['launches'] = [];
  const decisions: World['decisions'] = [];
  const enables: World['enables'] = [];
  let enableRefusal: string | null = null;

  const actions: TelegramPersonActions = {
    async orderToFury(userId, o) {
      if (options.zenoCheck) {
        const on = await db.pg.query(
          `select 1 from public.client_agents where client_id = $1 and agent_slug = 'nick-fury' and enabled`,
          [o.clientId],
        );
        if (on.rows.length === 0)
          return {
            ok: false,
            reason: 'Zeno (Nick Fury) è spento per Palestra Demo: accendilo dalla scheda cliente',
            refusal: 'agent_off_for_client',
          };
      }
      // come lo farebbe `AgentLauncher`: un job accodato DALLA persona (RLS), con la chiave anti-doppione
      const inserted = await db.asUser(userId, (tx) =>
        tx.query<{ id: string }>(
          `insert into public.job_queue (workspace_id, client_id, kind, source, payload, dedupe_key)
           values ($1, $2, 'agent_run', 'manual', $3, $4)
           on conflict (workspace_id, dedupe_key) do nothing returning id`,
          [o.workspaceId, o.clientId, JSON.stringify({ instructions: o.text }), o.dedupeKey],
        ),
      );
      let id = inserted.rows[0]?.id;
      if (!id)
        id = (
          await db.pg.query<{ id: string }>(
            'select id from public.job_queue where workspace_id = $1 and dedupe_key = $2',
            [o.workspaceId, o.dedupeKey],
          )
        ).rows[0]?.id;
      if (!id) return { ok: false, reason: 'job non accodato' };
      launches.push({ userId, clientId: o.clientId, text: o.text, dedupeKey: o.dedupeKey, jobId: id });
      return { ok: true, jobId: id };
    },
    async decideDraft(userId, input) {
      const store = new PgliteDataStore(db, userId);
      try {
        if (input.decision.action === 'approve')
          await store.drafts.decide(input.draftId, { status: 'approved' });
        else await store.drafts.decide(input.draftId, { status: 'rejected', reason: input.decision.reason });
      } catch (e) {
        return { ok: false, reason: (e as Error).message };
      }
      decisions.push({
        userId,
        draftId: input.draftId,
        action: input.decision.action,
        ...(input.decision.action === 'reject' ? { reason: input.decision.reason } : {}),
      });
      return { ok: true };
    },
    async enableAgentForClient(userId, input) {
      if (enableRefusal) return { ok: false, reason: enableRefusal };
      // come `setClientAgent` dell'app: la sessione della persona, le RLS di `client_agents` decidono
      try {
        await new PgliteDataStore(db, userId).clients.setAgentEnabled(input.clientId, input.agentSlug, true);
      } catch (e) {
        enables.push({ userId, clientId: input.clientId, ok: false });
        return { ok: false, reason: (e as Error).message };
      }
      enables.push({ userId, clientId: input.clientId, ok: true });
      return { ok: true };
    },
  };

  const bot = new TelegramBot({
    store: botStore,
    api,
    audio,
    actions,
    appUrl: options.appUrl === undefined ? 'https://hq.example.test' : options.appUrl,
  });
  const repoFor = (userId: string) => createTelegramRepository(new PgGateway(db, userId));

  const world: World = {
    db,
    api,
    audio,
    transcriber,
    updates,
    bot,
    botStore,
    launches,
    decisions,
    enables,
    refuseEnable(reason) {
      enableRefusal = reason;
    },
    repoFor,
    async drain(times = 6) {
      for (let i = 0; i < times; i++) {
        // il ritmo per chat (1 s tra invii, 3 s tra modifiche) lo rispetta il DB: nei test si sposta indietro il tempo
        await db.pg.query(
          `update public.telegram_outbox set sent_at = sent_at - interval '10 seconds' where sent_at is not null`,
        );
        await db.pg.query(
          `update public.telegram_outbox set not_before = now() - interval '1 second' where status = 'queued' and not_before > now() and error is null`,
        );
        const r = await bot.drainOutbox({ limit: 50 });
        if (r.sent + r.edited + r.answered + r.retried + r.dropped + r.failed === 0) break;
      }
    },
    async linkPerson(userId, who) {
      const { code } = await repoFor(userId).createUserCode(SP);
      await bot.handleUpdate(updates.message({ chat: privateChat(who), from: who, text: `/start ${code}` }));
    },
    async linkGroup(chat = GROUP, by = { userId: U.giovanni, who: PEOPLE.giovanni }) {
      const { code } = await repoFor(by.userId).createGroupCode(CLIENT);
      await bot.handleUpdate(updates.message({ chat, from: by.who, text: `/collega ${code}` }));
    },
    async enableTranscriber() {
      await db.pg.query(
        `update public.devices set capabilities = array['claude', 'transcriber'], last_seen_at = now() where id = $1`,
        [DEVICE_OPERATORE],
      );
    },
    async transcribeAll() {
      const store = new PgliteDataStore(db, U.operatore);
      const worker = new Worker({
        queue: new JobQueue({ jobs: store.jobs }),
        workspaceId: SP,
        deviceId: DEVICE_OPERATORE,
        userId: U.operatore,
        capabilities: async () => ['claude', 'transcriber'],
        handlers: {
          transcription: createTranscriptionHandler({
            repo: repoFor(U.operatore),
            dictation: { submitTranscript: async () => Promise.reject(new Error('nessuna dettatura qui')) },
            audio,
            transcriber,
          }),
        },
      });
      let n = 0;
      for (let i = 0; i < 5; i++) {
        const before = (
          await db.pg.query<{ n: number }>(
            `select count(*)::int as n from public.job_queue where kind = 'transcription' and status = 'queued'`,
          )
        ).rows[0]!.n;
        if (before === 0) break;
        await worker.tick();
        n += before;
      }
      return n;
    },
    async voice(who, transcript, o = {}) {
      const chat = o.chat ?? GROUP;
      const fileId = `voice-${Math.random().toString(36).slice(2)}`;
      const bytes = encodeFakeVoice(transcript);
      api.addFile(fileId, bytes);
      const u = updates.message({
        chat,
        from: who,
        voice: { fileId, seconds: o.seconds ?? 14, size: bytes.byteLength },
        ...(o.threadId ? { threadId: o.threadId } : {}),
      });
      await bot.handleUpdate(u);
      return u.message.message_id;
    },
    async tokens(kind, proposalId) {
      const r = await db.pg.query<{ token: string }>(
        proposalId
          ? 'select token from public.telegram_actions where kind = $1 and proposal_id = $2 order by created_at'
          : 'select token from public.telegram_actions where kind = $1 order by created_at',
        proposalId ? [kind, proposalId] : [kind],
      );
      return r.rows.map((x) => x.token);
    },
    close: () => db.close(),
  };
  return world;
}
