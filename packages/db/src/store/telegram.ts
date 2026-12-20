import {
  heroNameOf,
  type Id,
  TelegramActionClaim,
  type TelegramBotStore,
  type TelegramBotStoreExtras,
  TelegramCodeStatus,
  TelegramGroup,
  type TelegramGroupRow,
  TelegramIssuedCode,
  TelegramOrderCreateStatus,
  TelegramOrderProposal,
  TelegramOutboxItem,
  type TelegramRenderAction,
  type TelegramRenderReader,
  type TelegramRepository,
  TelegramSender,
  type TelegramStatusAgentLine,
  TelegramStatusMessage,
  TelegramUserLink,
} from '@hq/core';
import { z } from 'zod';
import { f, type Gateway, HqStoreError, type Row } from './gateway.ts';
import { camelize } from './mappers.ts';

/**
 * Store del bot Telegram sulle RPC e sulle tabelle di `20261219001900_telegram.sql`.
 *
 * Due facce, due gateway:
 * - `createTelegramRepository(g)` lavora con la SESSIONE di una persona (RLS): codici, collegamenti, gruppi, consegna
 *   delle trascrizioni dal computer che le ha prese;
 * - `createTelegramBotStore(g)` lavora SOLO con il ruolo di servizio, nel server fidato: le RPC del bot sono revocate
 *   ad `authenticated` (un membro non può far agire il bot come un altro) e qui non si passa mai da una sessione.
 *   Un gateway con una persona viene rifiutato.
 */

const parse = <S extends z.ZodType>(schema: S, row: Row): z.output<S> => schema.parse(camelize(row));

const asObject = (v: unknown, what: string): Row => {
  if (!v || typeof v !== 'object' || Array.isArray(v))
    throw new HqStoreError(`${what}: risposta inattesa dal database`, 'P0002');
  return v as Row;
};

const CodeResult = z.object({
  status: z.string(),
  workspaceId: z.string().nullable().default(null),
  userId: z.string().nullable().default(null),
});
const GroupCodeResult = z.object({
  status: z.string(),
  groupId: z.string().nullable().default(null),
  clientId: z.string().nullable().default(null),
  workspaceId: z.string().nullable().default(null),
});

// -----------------------------------------------------------------------------
// Sessione della persona
// -----------------------------------------------------------------------------

export function createTelegramRepository(g: Gateway): TelegramRepository {
  const requireUser = async (what: string): Promise<string> => {
    const id = await g.currentUserId();
    if (!id) throw new HqStoreError(`${what}: serve una persona con sessione`, '42501');
    return id;
  };
  return {
    async getMyLink(workspaceId) {
      const userId = await requireUser('getMyLink');
      const rows = await g.select('telegram_user_links', {
        where: [f.eq('workspace_id', workspaceId), f.eq('user_id', userId)],
        limit: 1,
      });
      return rows[0] ? parse(TelegramUserLink, rows[0]) : null;
    },
    async listLinks(workspaceId) {
      const rows = await g.select('telegram_user_links', {
        where: [f.eq('workspace_id', workspaceId)],
        order: [{ column: 'linked_at' }],
      });
      return rows.map((r) => parse(TelegramUserLink, r));
    },
    async createUserCode(workspaceId) {
      const r = await g.rpc('create_telegram_user_code', { p_workspace_id: workspaceId }, 'scalar');
      return TelegramIssuedCode.parse(asObject(r, 'codice'));
    },
    async unlinkUser(workspaceId, userId) {
      const r = await g.rpc(
        'unlink_telegram_user',
        { p_workspace_id: workspaceId, p_user_id: userId },
        'scalar',
      );
      return r === true;
    },
    async createGroupCode(clientId) {
      const r = await g.rpc('create_telegram_group_code', { p_client_id: clientId }, 'scalar');
      return TelegramIssuedCode.parse(asObject(r, 'codice'));
    },
    async listGroups(workspaceId, options = {}) {
      const where = [f.eq('workspace_id', workspaceId), f.isNull('unlinked_at')];
      if (options.clientId) where.push(f.eq('client_id', options.clientId));
      const rows = await g.select('telegram_groups', { where, order: [{ column: 'linked_at' }] });
      if (rows.length === 0) return [];
      const clients = await g.select('clients', {
        where: [
          f.eq('workspace_id', workspaceId),
          f.in(
            'id',
            rows.map((r) => r.client_id),
          ),
        ],
      });
      const linkers = [
        ...new Set(rows.map((r) => r.linked_by).filter((x): x is string => typeof x === 'string')),
      ];
      const members = linkers.length
        ? await g.select('members', {
            where: [f.eq('workspace_id', workspaceId), f.in('user_id', linkers)],
          })
        : [];
      return rows.map((r): TelegramGroupRow => {
        const group = parse(TelegramGroup, r);
        return {
          ...group,
          clientName: String(clients.find((c) => c.id === r.client_id)?.name ?? ''),
          linkedByName:
            (members.find((m) => m.user_id === r.linked_by)?.display_name as string | undefined) ?? null,
        };
      });
    },
    async unlinkGroup(groupId) {
      const r = await g.rpc('unlink_telegram_group', { p_group_id: groupId }, 'row');
      return parse(TelegramGroup, asObject(r, 'gruppo'));
    },
    async updateGroup(groupId, patch) {
      const r = await g.rpc(
        'update_telegram_group',
        {
          p_group_id: groupId,
          p_notify: patch.notify ?? null,
          p_orders_per_hour: patch.ordersPerHour ?? null,
        },
        'row',
      );
      return parse(TelegramGroup, asObject(r, 'gruppo'));
    },
    async submitTranscript(jobId, deviceId, result) {
      const r = await g.rpc(
        'submit_telegram_transcript',
        { p_job_id: jobId, p_device_id: deviceId, p_result: result },
        'row',
        { json: ['p_result'] },
      );
      return parse(TelegramOrderProposal, asObject(r, 'proposta'));
    },
  };
}

// -----------------------------------------------------------------------------
// Ruolo di servizio (server fidato)
// -----------------------------------------------------------------------------

const JOB_STATE: Record<string, 'queued' | 'running' | 'done' | 'failed' | 'cancelled'> = {
  queued: 'queued',
  claimed: 'running',
  running: 'running',
  succeeded: 'done',
  failed: 'failed',
  cancelled: 'cancelled',
};

const RUN_STATE: Record<string, TelegramStatusAgentLine['state']> = {
  queued: 'queued',
  running: 'working',
  awaiting_approval: 'waiting_approval',
  succeeded: 'done',
  failed: 'failed',
  cancelled: 'failed',
};

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));

function renderReader(g: Gateway): TelegramRenderReader {
  const one = async (table: string, where: ReturnType<typeof f.eq>[]): Promise<Row | null> =>
    (await g.select(table, { where, limit: 1 }))[0] ?? null;
  const clientName = async (clientId: Id): Promise<string | null> =>
    ((await one('clients', [f.eq('id', clientId)]))?.name as string | undefined) ?? null;
  const personName = async (workspaceId: Id, userId: Id): Promise<string | null> =>
    ((await one('members', [f.eq('workspace_id', workspaceId), f.eq('user_id', userId)]))?.display_name as
      | string
      | undefined) ?? null;
  const proposalRow = (id: Id) => one('telegram_order_proposals', [f.eq('id', id)]);

  return {
    async actionsOf(outboxId): Promise<TelegramRenderAction[]> {
      const rows = await g.select('telegram_actions', {
        where: [f.eq('outbox_id', outboxId)],
        order: [{ column: 'created_at' }],
      });
      return rows.map((r) => ({
        token: r.token as string,
        kind: r.kind as TelegramRenderAction['kind'],
        usedAt: r.used_at ? iso(r.used_at) : null,
        expiresAt: iso(r.expires_at),
      }));
    },

    async proposal(proposalId) {
      const row = await proposalRow(proposalId);
      if (!row) return null;
      const proposal = parse(TelegramOrderProposal, row);
      const [client, requester, confirmer] = await Promise.all([
        clientName(proposal.clientId),
        personName(proposal.workspaceId, proposal.requestedBy),
        proposal.confirmedBy ? personName(proposal.workspaceId, proposal.confirmedBy) : null,
      ]);
      return {
        proposal,
        clientName: client ?? 'cliente',
        requesterName: requester ?? 'qualcuno',
        confirmerName: confirmer,
      };
    },

    async status(statusMessageId) {
      const sRow = await one('telegram_status_messages', [f.eq('id', statusMessageId)]);
      if (!sRow) return null;
      const status = parse(TelegramStatusMessage, sRow);
      const pRow = await proposalRow(status.proposalId);
      if (!pRow) return null;
      const proposal = parse(TelegramOrderProposal, pRow);
      const job = proposal.jobId ? await one('job_queue', [f.eq('id', proposal.jobId)]) : null;
      // agenti del cliente dall'apertura della diretta: l'ultima run di ciascuno e la sua ultima riga in chat
      const since = status.createdAt;
      const runs = await g.select('runs', {
        where: [f.eq('client_id', status.clientId), f.gte('created_at', since)],
        order: [{ column: 'created_at' }],
        limit: 100,
      });
      const lastRun = new Map<string, Row>();
      for (const r of runs) lastRun.set(String(r.agent_slug), r);
      const chat = await g.select('chat_messages', {
        where: [f.eq('client_id', status.clientId), f.eq('author_type', 'agent'), f.gte('created_at', since)],
        order: [{ column: 'created_at', desc: true }],
        limit: 100,
      });
      const lastLine = new Map<string, string>();
      for (const m of chat) {
        const slug = String(m.author_agent_slug);
        if (!lastLine.has(slug)) lastLine.set(slug, String(m.text));
      }
      const agents: TelegramStatusAgentLine[] = [...lastRun.entries()].map(([slug, r]) => ({
        agentSlug: slug,
        heroName: heroNameOf(slug),
        state: RUN_STATE[String(r.status)] ?? 'queued',
        lastLine: lastLine.get(slug) ?? null,
      }));
      return {
        status,
        proposal,
        clientName: (await clientName(status.clientId)) ?? 'cliente',
        jobState: job ? (JOB_STATE[String(job.status)] ?? null) : null,
        runId: (job?.run_id as string | null | undefined) ?? null,
        agents,
      };
    },

    async draft(draftId) {
      const d = await one('drafts', [f.eq('id', draftId)]);
      if (!d) return null;
      return {
        draftId: d.id as string,
        title: String(d.title),
        agentSlug: String(d.agent_slug),
        heroName: heroNameOf(String(d.agent_slug)),
        clientName: d.client_id ? await clientName(d.client_id as string) : null,
        requiresCapo: d.requires_capo === true,
        status: String(d.status),
        decidedByName: d.decided_by
          ? await personName(d.workspace_id as string, d.decided_by as string)
          : null,
        decisionReason: (d.decision_reason as string | null) ?? null,
      };
    },

    async chatMessage(chatMessageId) {
      const m = await one('chat_messages', [f.eq('id', chatMessageId)]);
      if (!m) return null;
      return {
        authorName: String(m.author_name),
        kind: String(m.kind),
        text: String(m.text),
        runId: (m.run_id as string | null) ?? null,
      };
    },

    clientName,
    personName,
  };
}

export type TelegramBotStoreWithExtras = TelegramBotStore & TelegramBotStoreExtras;

/** Il lato del bot. Il gateway DEVE essere del ruolo di servizio (nessuna persona). */
export function createTelegramBotStore(g: Gateway): TelegramBotStoreWithExtras {
  const views = renderReader(g);
  let checked = false;
  /** Il bot non usa mai la sessione di una persona: lo si verifica alla prima chiamata. */
  const guard = async (): Promise<void> => {
    if (checked) return;
    if ((await g.currentUserId()) !== null)
      throw new HqStoreError(
        'lo store del bot Telegram usa solo il ruolo di servizio: un gateway con una persona non è ammesso',
        '42501',
      );
    checked = true;
  };
  const rpc = async (fn: string, args: Row, shape: 'scalar' | 'row' | 'rows', json?: string[]) => {
    await guard();
    return g.rpc(fn, args, shape, json ? { json } : {});
  };
  const proposalById = async (id: Id) => {
    await guard();
    const rows = await g.select('telegram_order_proposals', { where: [f.eq('id', id)], limit: 1 });
    return rows[0] ? parse(TelegramOrderProposal, rows[0]) : null;
  };

  return {
    updates: {
      async record(updateId, kind) {
        return (
          (await rpc('record_telegram_update', { p_update_id: updateId, p_kind: kind }, 'scalar')) === true
        );
      },
    },
    contacts: {
      async shouldHint(telegramUserId) {
        return (await rpc('telegram_should_hint', { p_telegram_user_id: telegramUserId }, 'scalar')) === true;
      },
    },
    links: {
      async consumeUserCode(code, actor) {
        const r = CodeResult.parse(
          asObject(
            await rpc(
              'consume_telegram_user_code',
              {
                p_code: code,
                p_telegram_user_id: actor.telegramUserId,
                p_username: actor.username,
                p_first_name: actor.firstName,
              },
              'scalar',
            ),
            'codice',
          ),
        );
        return { status: TelegramCodeStatus.parse(r.status), workspaceId: r.workspaceId, userId: r.userId };
      },
      async resolveSender(place, telegramUserId) {
        const r = await rpc(
          'resolve_telegram_sender',
          { p_chat_id: place.chatId, p_thread_id: place.messageThreadId, p_telegram_user_id: telegramUserId },
          'scalar',
        );
        return TelegramSender.parse(asObject(r, 'mittente'));
      },
    },
    groups: {
      async consumeGroupCode(code, actor, place) {
        const r = GroupCodeResult.parse(
          asObject(
            await rpc(
              'consume_telegram_group_code',
              {
                p_code: code,
                p_telegram_user_id: actor.telegramUserId,
                p_chat_id: place.chatId,
                p_thread_id: place.messageThreadId,
                p_chat_type: place.chatType,
                p_title: place.title,
              },
              'scalar',
            ),
            'codice',
          ),
        );
        return {
          status: TelegramCodeStatus.parse(r.status),
          groupId: r.groupId,
          clientId: r.clientId,
          workspaceId: r.workspaceId,
        };
      },
      async unlinkChat(place, telegramUserId) {
        const r = z
          .object({ status: z.enum(['ok', 'not_linked', 'not_allowed']), groupId: z.string().nullable() })
          .parse(
            asObject(
              await rpc(
                'unlink_telegram_chat',
                {
                  p_chat_id: place.chatId,
                  p_thread_id: place.messageThreadId,
                  p_telegram_user_id: telegramUserId,
                },
                'scalar',
              ),
              'scollegamento',
            ),
          );
        return r;
      },
      async migrateChat(fromChatId, toChatId) {
        return Number(
          await rpc(
            'migrate_telegram_chat',
            { p_from_chat_id: fromChatId, p_to_chat_id: toChatId },
            'scalar',
          ),
        );
      },
    },
    proposals: {
      async create(input) {
        const r = z.object({ status: TelegramOrderCreateStatus, proposalId: z.string().nullable() }).parse(
          asObject(
            await rpc(
              'create_telegram_order',
              {
                p_chat_id: input.place.chatId,
                p_thread_id: input.place.messageThreadId,
                p_telegram_user_id: input.telegramUserId,
                p_source_message_id: input.sourceMessageId,
                p_source: input.source,
                p_text: input.text ?? null,
                p_voice_duration_seconds: input.voiceDurationSeconds ?? null,
              },
              'scalar',
            ),
            'ordine',
          ),
        );
        return { status: r.status, proposal: r.proposalId ? await proposalById(r.proposalId) : null };
      },
      async startTranscription(proposalId, input) {
        const r = z
          .object({ status: z.enum(['ok', 'no_transcriber', 'stale']), jobId: z.string().nullable() })
          .parse(
            asObject(
              await rpc(
                'start_telegram_transcription',
                { p_proposal_id: proposalId, p_storage_path: input.storagePath, p_mime_type: input.mimeType },
                'scalar',
              ),
              'trascrizione',
            ),
          );
        return r;
      },
      async finishLaunch(proposalId, outcome) {
        const r = await rpc(
          'finish_telegram_order_launch',
          {
            p_proposal_id: proposalId,
            p_job_id: 'jobId' in outcome ? outcome.jobId : null,
            p_error: 'error' in outcome ? outcome.error : null,
            p_refusal: 'error' in outcome ? (outcome.refusal ?? null) : null,
          },
          'row',
        );
        return parse(TelegramOrderProposal, asObject(r, 'proposta'));
      },
      async finishZenoEnable(token, outcome) {
        const r = await rpc(
          'finish_telegram_zeno_enable',
          { p_token: token, p_error: 'error' in outcome ? outcome.error : null },
          'row',
        );
        return parse(TelegramOrderProposal, asObject(r, 'proposta'));
      },
      get: proposalById,
    },
    actions: {
      async claim(token, place, telegramUserId) {
        const r = await rpc(
          'claim_telegram_action',
          {
            p_token: token,
            p_chat_id: place.chatId,
            p_thread_id: place.messageThreadId,
            p_telegram_user_id: telegramUserId,
          },
          'scalar',
        );
        return TelegramActionClaim.parse(asObject(r, 'pulsante'));
      },
      async claimReply(place, replyToMessageId, telegramUserId) {
        const r = await rpc(
          'claim_telegram_reply',
          {
            p_chat_id: place.chatId,
            p_thread_id: place.messageThreadId,
            p_reply_to_message_id: replyToMessageId,
            p_telegram_user_id: telegramUserId,
          },
          'scalar',
        );
        return TelegramActionClaim.parse(asObject(r, 'risposta'));
      },
    },
    statusMessages: {
      async get(statusMessageId) {
        await guard();
        const rows = await g.select('telegram_status_messages', {
          where: [f.eq('id', statusMessageId)],
          limit: 1,
        });
        return rows[0] ? parse(TelegramStatusMessage, rows[0]) : null;
      },
    },
    views,
    outbox: {
      // Non c'è una RPC per mettere in coda un avviso: lo fa il bot, con il ruolo di servizio, direttamente sulla tabella
      // (`dedupe_key` unica: un avviso con la stessa chiave non si ripete).
      async enqueueNotice(input) {
        await guard();
        const intent: Row = { type: 'notice', notice: input.notice };
        if (input.clientId) intent.clientId = input.clientId;
        if (input.userId) intent.userId = input.userId;
        const row: Row = {
          workspace_id: input.workspaceId,
          chat_id: input.place.chatId,
          message_thread_id: input.place.messageThreadId,
          method: 'send',
          intent,
          reply_to_message_id: input.replyToMessageId ?? null,
          dedupe_key: input.dedupeKey ?? null,
        };
        await g.insert(
          'telegram_outbox',
          row,
          input.dedupeKey ? { onConflict: ['dedupe_key'], ignoreDuplicates: true } : {},
        );
      },
      async enqueueCallbackAnswer(input) {
        await guard();
        await g.insert('telegram_outbox', {
          workspace_id: input.workspaceId,
          chat_id: input.place.chatId,
          message_thread_id: input.place.messageThreadId,
          method: 'answer_callback',
          intent: { type: 'callback_answer', callbackQueryId: input.callbackQueryId, notice: input.notice },
        });
      },
      async claim(limit = 10, leaseSeconds = 30) {
        const rows = (await rpc(
          'claim_telegram_outbox',
          { p_limit: limit, p_lease_seconds: leaseSeconds },
          'rows',
        )) as Row[];
        // le risposte ai tocchi per prime (l'ordine di `update … returning` non è garantito), poi per arrivo
        const items = rows
          .map((r) => parse(TelegramOutboxItem, r))
          .sort(
            (a, b) =>
              Number(b.method === 'answer_callback') - Number(a.method === 'answer_callback') ||
              a.createdAt.localeCompare(b.createdAt),
          );
        // la modifica della proposta non ha il messaggio nella coda: è quello legato alla proposta (`proposal_message_id`)
        for (const item of items) {
          if (
            item.method === 'edit' &&
            item.targetMessageId === null &&
            item.intent.type === 'order_outcome'
          ) {
            const p = await g.select('telegram_order_proposals', {
              where: [f.eq('id', item.intent.proposalId)],
              limit: 1,
            });
            const id = p[0]?.proposal_message_id;
            if (id != null) item.targetMessageId = Number(id);
          }
        }
        return items;
      },
      async complete(outboxId, result, textHash = null) {
        await rpc(
          'complete_telegram_outbox',
          { p_outbox_id: outboxId, p_result: result, p_text_hash: textHash },
          'scalar',
          ['p_result'],
        );
      },
    },
    async sweep() {
      const r = z
        .object({
          expiredProposals: z.number(),
          finishedStatus: z.number(),
          recoveredLaunches: z.number(),
          deleted: z.number(),
        })
        .parse(asObject(await rpc('telegram_sweep', {}, 'scalar'), 'pulizia'));
      return r;
    },

    // --- letture e scritture oltre la porta (decisione 157) ---
    updateRetry: {
      async forget(updateId) {
        await rpc('forget_telegram_update', { p_update_id: updateId }, 'scalar');
      },
    },
    linkLookup: {
      async find(telegramUserId) {
        await guard();
        const rows = await g.select('telegram_user_links', {
          where: [f.eq('telegram_user_id', telegramUserId)],
          limit: 1,
        });
        const r = rows[0];
        return r ? { workspaceId: r.workspace_id as string, userId: r.user_id as string } : null;
      },
    },
    voiceCleanup: {
      async pending(limit = 20) {
        await guard();
        const rows = await g.select('telegram_order_proposals', {
          where: [f.notNull('voice_storage_path'), f.neq('status', 'transcribing')],
          limit,
        });
        return rows.map((r) => ({ proposalId: r.id as string, path: r.voice_storage_path as string }));
      },
      async done(proposalId) {
        await guard();
        await g.update('telegram_order_proposals', [f.eq('id', proposalId)], { voice_storage_path: null });
      },
    },
  };
}
