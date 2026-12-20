import {
  createTranscriptionHandler,
  DEMO_USER_IDS,
  encodeFakeVoice,
  FakeTelegramApi,
  FakeVoiceTranscriber,
  JobQueue,
  MemoryVoiceAudioStore,
  PILOT_CLIENT_ID,
  TelegramBot,
  type TelegramPersonActions,
  UpdateFactory,
  WORKSPACE_IDS,
  Worker,
} from '@hq/core';
import { PgGateway } from '../store/pg-gateway.ts';
import { PgliteDataStore } from '../store/pglite-store.ts';
import { createTelegramBotStore, createTelegramRepository } from '../store/telegram.ts';

const U = DEMO_USER_IDS;
const WS = WORKSPACE_IDS.salesProcess;
const CLIENT = PILOT_CLIENT_ID;
const DEVICE_OPERATORE = '373f7256-8e94-4bf3-8728-c629073ef53a';

export interface TelegramDemoResult {
  /** Conversazione del gruppo, una riga per messaggio del bot. */
  group: string[];
  launchedBy: string | null;
  /** Chi ha acceso Zeno dal gruppo ([Accendi Zeno] → Sì), come in app. */
  zenoEnabledBy: string | null;
  draftStatus: string;
  decidedBy: string | null;
}

/**
 * Demo da terminale del bot Telegram (Fase 1, tutto finto: nessun bot vero, nessun token, nessuna rete):
 * collega persona → collega gruppo → vocale finto "prepara le risposte alle recensioni" → trascrizione dal "computer"
 * → Vai → Zeno spento per il cliente: "Non partito" → [Accendi Zeno] → Sì → di nuovo Vai → stato in diretta → bozza →
 * Approva (con seconda conferma).
 */
export async function runTelegramDemo(
  options: { log?: (line: string) => void } = {},
): Promise<TelegramDemoResult> {
  const log = options.log ?? ((l: string) => console.log(l));
  const store = await PgliteDataStore.create();
  const db = store.db;
  try {
    const api = new FakeTelegramApi({ botUsername: 'HqLabSimBot' });
    const audio = new MemoryVoiceAudioStore();
    const updates = new UpdateFactory({ messageIds: (c) => api.allocateMessageId(c) });
    const botStore = createTelegramBotStore(new PgGateway(db, null));
    const repoFor = (userId: string) => createTelegramRepository(new PgGateway(db, userId));
    let launchedBy: string | null = null;
    let zenoEnabledBy: string | null = null;
    const actions: TelegramPersonActions = {
      async orderToFury(userId, o) {
        // come AgentLauncher: con Zeno spento per il cliente l'ordine non parte, e lo si dice
        const on = await db.pg.query(
          `select 1 from public.client_agents where client_id = $1 and agent_slug = 'nick-fury' and enabled`,
          [o.clientId],
        );
        if (on.rows.length === 0)
          return {
            ok: false,
            reason: 'Zeno (Nick Fury) è spento per questo cliente: accendilo dalla scheda cliente',
            refusal: 'agent_off_for_client',
          };
        // come lo farebbe AgentLauncher: un job accodato DALLA persona, con la chiave anti-doppione
        const r = await db.asUser(userId, (tx) =>
          tx.query<{ id: string }>(
            `insert into public.job_queue (workspace_id, client_id, kind, source, agent_slug, payload, dedupe_key)
             values ($1, $2, 'agent_run', 'manual', 'nick-fury', $3, $4)
             on conflict (workspace_id, dedupe_key) do nothing returning id`,
            [o.workspaceId, o.clientId, JSON.stringify({ instructions: o.text }), o.dedupeKey],
          ),
        );
        launchedBy = userId;
        return r.rows[0] ? { ok: true, jobId: r.rows[0].id } : { ok: false, reason: 'già accodato' };
      },
      async decideDraft(userId, input) {
        await new PgliteDataStore(db, userId).drafts.decide(input.draftId, { status: 'approved' });
        return { ok: true };
      },
      async enableAgentForClient(userId, input) {
        // come `setClientAgent` dell'app: sessione della persona, RLS di `client_agents`
        await new PgliteDataStore(db, userId).clients.setAgentEnabled(input.clientId, input.agentSlug, true);
        zenoEnabledBy = userId;
        return { ok: true };
      },
    };
    const bot = new TelegramBot({ store: botStore, api, audio, actions, appUrl: 'https://hq.example.test' });
    const drain = async () => {
      for (let i = 0; i < 6; i++) {
        // il ritmo per chat lo applica il DB (1 s tra invii): nella demo si accorcia l'attesa
        await db.pg.query(
          `update public.telegram_outbox set sent_at = sent_at - interval '10 seconds' where sent_at is not null`,
        );
        await db.pg.query(
          `update public.telegram_outbox set not_before = now() - interval '1 second' where status = 'queued' and error is null`,
        );
        const r = await bot.drainOutbox({ limit: 50 });
        if (r.sent + r.edited + r.answered + r.dropped + r.retried + r.failed === 0) return;
      }
    };
    const GROUP = { id: -1001000000001, type: 'supergroup' as const, title: 'Palestra Demo · HQ' };
    const giovanni = { id: 7001, firstName: 'Giovanni' };
    const privateChat = { id: giovanni.id, type: 'private' as const };
    const show = (title: string, chatId: number) => {
      log(`\n— ${title}`);
      for (const m of api.messagesIn(chatId)) {
        const btn = m.buttons
          .flat()
          .map((b) => `[${b.text}]`)
          .join(' ');
        log(`  bot: ${m.text.replace(/\n/g, '\n       ')}${btn ? `   ${btn}` : ''}`);
      }
    };
    const press = async (messageId: number, text: string) => {
      const data = api.callbackDataOf(GROUP.id, messageId, text);
      if (!data) throw new Error(`nessun pulsante "${text}"`);
      await bot.handleUpdate(updates.callback({ chat: GROUP, from: giovanni, messageId, data }));
      await drain();
    };

    log('HQ Lab · bot Telegram (simulato: nessun bot vero, nessun token)\n');
    log("1. Giovanni genera il codice dall'app e scrive /start al bot");
    const { code } = await repoFor(U.giovanni).createUserCode(WS);
    await bot.handleUpdate(updates.message({ chat: privateChat, from: giovanni, text: `/start ${code}` }));
    await drain();
    show('chat privata con il bot', giovanni.id);

    log('\n2. Dalla scheda cliente il codice del gruppo; /collega nel gruppo');
    const group = await repoFor(U.giovanni).createGroupCode(CLIENT);
    await bot.handleUpdate(updates.message({ chat: GROUP, from: giovanni, text: `/collega ${group.code}` }));
    await drain();

    log('\n3. Un computer della squadra dichiara "transcriber"; Giovanni manda un vocale (finto)');
    await db.pg.query(
      `update public.devices set capabilities = array['claude', 'transcriber'], last_seen_at = now() where id = $1`,
      [DEVICE_OPERATORE],
    );
    const bytes = encodeFakeVoice('prepara le risposte alle recensioni');
    api.addFile('voce-1', bytes);
    await bot.handleUpdate(
      updates.message({
        chat: GROUP,
        from: giovanni,
        voice: { fileId: 'voce-1', seconds: 14, size: bytes.byteLength },
      }),
    );
    const op = new PgliteDataStore(db, U.operatore);
    const worker = new Worker({
      queue: new JobQueue({ jobs: op.jobs }),
      workspaceId: WS,
      deviceId: DEVICE_OPERATORE,
      userId: U.operatore,
      capabilities: async () => ['claude', 'transcriber'],
      handlers: {
        transcription: createTranscriptionHandler({
          repo: repoFor(U.operatore),
          audio,
          transcriber: new FakeVoiceTranscriber(),
          dictation: { submitTranscript: async () => Promise.reject(new Error('nessuna dettatura qui')) },
        }),
      },
    });
    await worker.tick();
    await drain();
    const proposal = api.messagesIn(GROUP.id).find((m) => m.text.startsWith('Ho capito'));
    if (!proposal) throw new Error('la proposta non è arrivata');
    show('gruppo', GROUP.id);

    log('\n4. Giovanni preme Vai, ma Zeno è spento per il cliente: "Non partito" con [Accendi Zeno]');
    await db.pg.query(
      `update public.client_agents set enabled = false where client_id = $1 and agent_slug = 'nick-fury'`,
      [CLIENT],
    );
    await press(proposal.messageId, 'Vai');
    show('gruppo', GROUP.id);

    log(
      '\n5. Accendi Zeno → "Accendo Zeno per …?" → Sì (come Giovanni, come in app): l\'ordine torna con Vai',
    );
    await press(proposal.messageId, 'Accendi Zeno');
    const ask = api
      .messagesIn(GROUP.id)
      .filter((m) => m.text.startsWith('Accendo Zeno'))
      .at(-1);
    if (!ask) throw new Error('manca la conferma di Accendi Zeno');
    await press(ask.messageId, 'Sì');
    const again = api.messagesIn(GROUP.id).at(-1);
    if (!again?.text.startsWith('Ho capito')) throw new Error("l'ordine non è stato riproposto");
    show('gruppo', GROUP.id);

    log("\n6. Vai: l'ordine parte COME Giovanni, la diretta si apre");
    await press(again.messageId, 'Vai');

    log('\n7. Zeno lavora: una bozza di Kai e un messaggio in chat; la diretta si aggiorna');
    await db.pg.query(
      `update public.job_queue set status = 'running' where dedupe_key like 'telegram:order:%'`,
    );
    await db.pg.query(`update public.telegram_groups set notify = 'all'`);
    await db.pg.query(
      `insert into public.runs (workspace_id, agent_slug, client_id, status) values ($1, 'tony-stark', $2, 'awaiting_approval')`,
      [WS, CLIENT],
    );
    await db.pg.query(
      `insert into public.chat_messages (workspace_id, client_id, channel, author_type, author_agent_slug, author_name, kind, text)
       values ($1, $2, $3, 'agent', 'tony-stark', 'Kai', 'status', 'Bozza pronta: 3 risposte alle recensioni.')`,
      [WS, CLIENT, `cliente:${CLIENT}`],
    );
    const draft = await db.pg.query<{ id: string }>(
      `insert into public.drafts (workspace_id, client_id, agent_slug, action_id, level, title, payload)
       values ($1, $2, 'tony-stark', 'pacchetto-annunci', 'draft', '3 risposte alle recensioni', '{"testo":"ciao"}') returning id`,
      [WS, CLIENT],
    );
    await drain();

    log('\n8. Approva → "Sicuro?" → Sì, approva (decide Giovanni, come in app)');
    const ready = api.messagesIn(GROUP.id).find((m) => m.text.startsWith('Bozza pronta'));
    if (!ready) throw new Error('la bozza non è arrivata');
    await press(ready.messageId, 'Approva');
    const confirm = api
      .messagesIn(GROUP.id)
      .filter((m) => m.text.startsWith('Sicuro'))
      .at(-1);
    if (!confirm) throw new Error('manca la seconda conferma');
    await press(confirm.messageId, 'Sì');
    await db.pg.query(
      `update public.job_queue set status = 'succeeded', completed_at = now() where dedupe_key like 'telegram:order:%'`,
    );
    await drain();
    show('gruppo, alla fine', GROUP.id);

    const d = (
      await db.pg.query<{ status: string; decided_by: string | null }>(
        'select status, decided_by from public.drafts where id = $1',
        [draft.rows[0]?.id],
      )
    ).rows[0];
    if (!d) throw new Error('bozza non trovata');
    log(
      `\nBozza: ${d.status}, decisa da ${d.decided_by === U.giovanni ? 'Giovanni' : d.decided_by}. Ordine lanciato da ${launchedBy === U.giovanni ? 'Giovanni' : launchedBy}.`,
    );
    log('Demo completata.');
    return {
      group: api.messagesIn(GROUP.id).map((m) => m.text),
      launchedBy,
      zenoEnabledBy,
      draftStatus: d.status,
      decidedBy: d.decided_by,
    };
  } finally {
    await store.close();
  }
}
