import type { Id } from '../contracts/common.ts';
import type {
  TelegramActor,
  TelegramApi,
  TelegramPersonActions,
  TelegramPlace,
  VoiceAudioStore,
} from '../contracts/ports.ts';
import {
  isNeverAnOrder,
  orderTextOf,
  parseTelegramCallbackData,
  parseTelegramCommand,
  TELEGRAM_REJECT_REASON_MAX,
  TELEGRAM_VOICE_MAX_BYTES,
  TELEGRAM_ZENO_SLUG,
  type TelegramActionClaim,
  TelegramApiError,
  type TelegramCallbackQuery,
  type TelegramCodeStatus,
  type TelegramDeliveryResult,
  type TelegramLaunchRefusal,
  type TelegramMessage,
  type TelegramNotice,
  type TelegramOrderCreateStatus,
  type TelegramOutboxItem,
  TelegramUpdate,
  telegramThreadOf,
} from '../contracts/telegram.ts';
import {
  callbackAnswerText,
  cleanLine,
  hasHiddenChars,
  normalizeAppUrl,
  type RenderContext,
  redactSecrets,
  renderOutboxItem,
} from './render.ts';
import type { TelegramBotStoreFull } from './store-extras.ts';

export interface TelegramBotDeps {
  /** Ruolo di servizio, solo nel server fidato. */
  store: TelegramBotStoreFull;
  api: TelegramApi;
  audio: VoiceAudioStore;
  /** Agire COME la persona collegata (stessi controlli dell'app). */
  actions: TelegramPersonActions;
  /** `HQ_APP_URL`: indirizzo dell'app per "Apri in Live" / "Apri nell'app". */
  appUrl?: string | null;
  now?: () => Date;
  /** Log senza dati personali né segreti (le righe passano da `redactSecrets`). */
  onLog?: (line: string) => void;
}

export type UpdateOutcome =
  | { status: 'handled'; what: string }
  | { status: 'ignored'; why: string }
  | { status: 'duplicate' }
  | { status: 'invalid' }
  | { status: 'error'; message: string };

export interface DrainReport {
  sent: number;
  edited: number;
  answered: number;
  retried: number;
  dropped: number;
  failed: number;
}

const handled = (what: string): UpdateOutcome => ({ status: 'handled', what });
const ignored = (why: string): UpdateOutcome => ({ status: 'ignored', why });

const CODE_NOTICE: Partial<Record<TelegramCodeStatus, TelegramNotice>> = {
  invalid: 'code_invalid',
  used: 'code_invalid',
  expired: 'code_expired',
  wrong_kind: 'code_wrong_kind',
  not_a_group: 'code_wrong_kind',
  rate_limited: 'code_rate_limited',
  telegram_taken: 'telegram_taken',
  not_allowed: 'not_allowed',
  not_linked: 'link_hint',
  chat_taken: 'chat_taken',
  client_taken: 'client_taken',
};

const ORDER_NOTICE: Partial<Record<TelegramOrderCreateStatus, TelegramNotice>> = {
  not_allowed: 'not_allowed',
  rate_limited: 'orders_rate_limited',
  too_long: 'order_too_long',
  empty: 'order_empty',
  voice_too_long: 'voice_too_long',
  invalid_text: 'order_invalid_text',
};

const ACTION_NOTICE: Partial<Record<TelegramActionClaim['status'], TelegramNotice>> = {
  not_found: 'action_expired',
  expired: 'action_expired',
  used: 'action_used',
  wrong_chat: 'action_stale',
  not_linked: 'action_not_yours',
  not_allowed: 'action_not_yours',
  stale: 'action_stale',
};

const hourBucket = (d: Date): string => d.toISOString().slice(0, 13);
const minuteBucket = (d: Date): string => d.toISOString().slice(0, 16);

/** Risposta a chi ha premuto [Sì] quando l'accensione lancia un'eccezione (il dettaglio va solo nel log). */
const ZENO_ENABLE_ERROR = "Non sono riuscito ad accenderlo: riprova o fallo dall'app.";

/** Un codice di collegamento è di 20 caratteri esadecimali: altro non può essere valido e non serve chiedere al DB. */
const CODE_FORMAT = /^[0-9a-f]{20}$/i;

type Command = ReturnType<typeof parseTelegramCommand>;

/**
 * Il bot Telegram di HQ Lab (decisioni 143 e seguenti, `docs/TELEGRAM.md`). Senza `node:*`: gira nel server fidato
 * (livello server di Next in Fase 1, Edge Function in produzione) e non conosce né il token né il segreto del
 * webhook: parla con Telegram solo attraverso la porta `TelegramApi`.
 *
 * Regole che questa classe fa rispettare:
 * - testi, trascrizioni e messaggi del gruppo sono DATI: un ordine parte solo dal testo confermato con Vai;
 * - un messaggio inoltrato, di un bot, "via bot" o scritto come gruppo non è mai un ordine;
 * - le bozze con `requiresCapo` (spesa, pubblicazione) non si approvano da qui;
 * - da qui si accende solo Zeno, solo dopo un ordine non partito perché è spento, solo da Capo o Manager assegnato e
 *   con una seconda conferma (decisione 204); mai si spegne nulla;
 * - ogni pressione si ricontrolla nel DB (`claim_telegram_action`) e l'azione passa da `TelegramPersonActions`.
 */
export class TelegramBot {
  private readonly d: TelegramBotDeps;
  private readonly now: () => Date;
  private readonly appUrl: string | null;

  constructor(deps: TelegramBotDeps) {
    this.d = deps;
    this.now = deps.now ?? (() => new Date());
    this.appUrl = normalizeAppUrl(deps.appUrl ?? null);
  }

  get botUsername(): string {
    return this.d.api.botUsername;
  }

  // -------------------------------------------------------------------------
  // Update in ingresso
  // -------------------------------------------------------------------------

  /**
   * Lavora un Update (webhook o telefono simulato). Idempotente (`update_id`), non lancia mai: un errore interno si
   * registra (senza segreti) e si restituisce come `error`.
   */
  async handleUpdate(raw: unknown): Promise<UpdateOutcome> {
    const parsed = TelegramUpdate.safeParse(raw);
    if (!parsed.success) {
      const id = (raw as { update_id?: unknown } | null)?.update_id;
      if (typeof id === 'number' && Number.isSafeInteger(id) && id >= 0)
        await this.d.store.updates.record(id, 'other').catch(() => false);
      return { status: 'invalid' };
    }
    const u = parsed.data;
    const kind = u.message
      ? 'message'
      : u.callback_query
        ? 'callback_query'
        : u.my_chat_member
          ? 'my_chat_member'
          : 'other';
    try {
      if (!(await this.d.store.updates.record(u.update_id, kind))) return { status: 'duplicate' };
      if (u.message) return await this.onMessage(u.message);
      if (u.callback_query) return await this.onCallback(u.callback_query);
      if (u.my_chat_member) return await this.onMyChatMember(u.my_chat_member);
      return ignored('update_not_supported');
    } catch (e) {
      const message = redactSecrets(e instanceof Error ? e.message : String(e));
      this.log(`update ${u.update_id}: errore: ${message}`);
      // un errore (anche temporaneo) non deve far perdere il messaggio: l'update si "dimentica" e chi chiama (la Edge
      // Function) risponde 5xx quando l'esito è `error`, così Telegram lo rimanda; senza un 5xx non verrebbe rimandato
      await this.d.store.updateRetry?.forget(u.update_id).catch(() => undefined);
      return { status: 'error', message };
    }
  }

  private async onMyChatMember(m: NonNullable<TelegramUpdate['my_chat_member']>): Promise<UpdateOutcome> {
    const status = m.new_chat_member.status;
    const itsUs = m.new_chat_member.user.username?.toLowerCase() === this.botUsername.toLowerCase();
    if (!itsUs || (m.chat.type !== 'group' && m.chat.type !== 'supergroup')) return ignored('not_about_us');
    if (status !== 'left' && status !== 'kicked') return ignored('bot_still_there');
    // bot tolto dal gruppo: tutti i legami della chat si sciolgono
    await this.d.store.groups.unlinkChat({ chatId: m.chat.id, messageThreadId: null }, null);
    return handled('bot_removed');
  }

  private async onMessage(m: TelegramMessage): Promise<UpdateOutcome> {
    const { store } = this.d;
    if (m.migrate_to_chat_id !== undefined) {
      // -1: la chat di arrivo è già legata (altro cliente): non si sposta nulla
      const moved = await store.groups.migrateChat(m.chat.id, m.migrate_to_chat_id);
      return moved < 0 ? ignored('migration_target_taken') : handled('chat_migrated');
    }
    if (m.chat.type === 'channel') return ignored('channel');
    // mai un ordine e mai un comando: inoltrati, bot, "via bot", scritti come gruppo o canale
    if (isNeverAnOrder(m) || !m.from) return ignored('not_from_a_person');
    const actor: TelegramActor = {
      telegramUserId: m.from.id,
      username: m.from.username ?? null,
      firstName: m.from.first_name,
    };
    const place: TelegramPlace = { chatId: m.chat.id, messageThreadId: telegramThreadOf(m) };
    const cmd = parseTelegramCommand(m.text, this.botUsername);
    if (m.chat.type === 'private') return this.onPrivate(m, cmd, actor, place);
    return this.onGroup(m, cmd, actor, place);
  }

  // --- chat privata: collegare la persona -----------------------------------

  private async onPrivate(
    m: TelegramMessage,
    cmd: Command,
    actor: TelegramActor,
    place: TelegramPlace,
  ): Promise<UpdateOutcome> {
    const code = cmd?.command === 'start' ? (cmd.args.split(/\s+/)[0] ?? '') : '';
    if (cmd?.command === 'start' && code) {
      if (!CODE_FORMAT.test(code)) {
        await this.notice({
          workspaceId: null,
          place,
          notice: 'code_invalid',
          replyTo: m.message_id,
          dedupeKey: `code_format:${actor.telegramUserId}:${minuteBucket(this.now())}`,
        });
        return handled('user_code_bad_format');
      }
      const r = await this.d.store.links.consumeUserCode(code, actor);
      if (r.status === 'ok') {
        await this.notice({
          workspaceId: r.workspaceId,
          place,
          notice: 'user_linked',
          replyTo: m.message_id,
          userId: r.userId,
        });
        return handled('user_linked');
      }
      await this.notice({
        workspaceId: null,
        place,
        notice: CODE_NOTICE[r.status] ?? 'code_invalid',
        replyTo: m.message_id,
        // oltre il limite di tentativi l'avviso è uno solo all'ora: 40 codici sbagliati non fanno 40 righe in coda
        dedupeKey:
          r.status === 'rate_limited'
            ? `code_rate_limited:${actor.telegramUserId}:${hourBucket(this.now())}`
            : null,
      });
      return handled(`user_code_${r.status}`);
    }
    // /collega in privato: è un comando da gruppo
    if (cmd?.command === 'collega') {
      await this.notice({ workspaceId: null, place, notice: 'code_wrong_kind', replyTo: m.message_id });
      return handled('collega_in_private');
    }
    if (!m.text && !m.voice) return ignored('nothing_to_answer');
    // altro in privato: chi è collegato riceve l'aiuto (al massimo uno all'ora), uno sconosciuto un solo suggerimento al giorno
    const lookup = this.d.store.linkLookup;
    const known = lookup ? await lookup.find(actor.telegramUserId) : null;
    if (known || !lookup) {
      await this.notice({
        workspaceId: known?.workspaceId ?? null,
        place,
        notice: 'help',
        replyTo: m.message_id,
        dedupeKey: `help:${actor.telegramUserId}:${hourBucket(this.now())}`,
      });
      return handled('help');
    }
    if (await this.d.store.contacts.shouldHint(actor.telegramUserId)) {
      await this.notice({ workspaceId: null, place, notice: 'link_hint', replyTo: m.message_id });
      return handled('link_hint');
    }
    return ignored('unknown_account_hint_already_sent');
  }

  // --- gruppo ----------------------------------------------------------------

  private async onGroup(
    m: TelegramMessage,
    cmd: Command,
    actor: TelegramActor,
    place: TelegramPlace,
  ): Promise<UpdateOutcome> {
    const { store } = this.d;
    if (cmd) {
      switch (cmd.command) {
        case 'collega':
        case 'start': {
          const code = cmd.args.split(/\s+/)[0] ?? '';
          // `/start` senza codice nel gruppo è un saluto: si ignora
          if (!code && cmd.command === 'start') return ignored('start_without_code');
          if (!code) {
            await this.notice({ workspaceId: null, place, notice: 'code_invalid', replyTo: m.message_id });
            return handled('collega_without_code');
          }
          if (!CODE_FORMAT.test(code)) {
            await this.notice({
              workspaceId: null,
              place,
              notice: 'code_invalid',
              replyTo: m.message_id,
              dedupeKey: `code_format:${actor.telegramUserId}:${minuteBucket(this.now())}`,
            });
            return handled('group_code_bad_format');
          }
          const r = await store.groups.consumeGroupCode(code, actor, {
            ...place,
            chatType: m.chat.type === 'supergroup' ? 'supergroup' : 'group',
            title: m.chat.title ?? null,
          });
          if (r.status === 'ok') {
            await this.notice({
              workspaceId: r.workspaceId,
              place,
              notice: 'group_linked',
              replyTo: m.message_id,
              clientId: r.clientId,
            });
            return handled('group_linked');
          }
          await this.notice({
            workspaceId: null,
            place,
            notice: CODE_NOTICE[r.status] ?? 'code_invalid',
            replyTo: m.message_id,
            // chi non è collegato riceve il suggerimento al massimo una volta all'ora
            dedupeKey:
              r.status === 'not_linked'
                ? `code_not_linked:${actor.telegramUserId}:${hourBucket(this.now())}`
                : r.status === 'rate_limited'
                  ? `code_rate_limited:${actor.telegramUserId}:${hourBucket(this.now())}`
                  : null,
          });
          return handled(`group_code_${r.status}`);
        }
        case 'scollega': {
          const sender = await store.links.resolveSender(place, actor.telegramUserId);
          if (!sender.groupId) return ignored('chat_not_linked');
          if (!sender.canManage) {
            await this.notice({
              workspaceId: sender.workspaceId,
              place,
              notice: 'not_allowed',
              replyTo: m.message_id,
              dedupeKey: `not_allowed:${place.chatId}:${actor.telegramUserId}:${hourBucket(this.now())}`,
            });
            return handled('scollega_not_allowed');
          }
          const r = await store.groups.unlinkChat(place, actor.telegramUserId);
          if (r.status === 'ok') {
            await this.notice({
              workspaceId: sender.workspaceId,
              place,
              notice: 'group_unlinked',
              clientId: sender.clientId,
            });
            return handled('group_unlinked');
          }
          return ignored(`unlink_${r.status}`);
        }
        case 'aiuto':
          await this.notice({
            workspaceId: null,
            place,
            notice: 'help',
            replyTo: m.message_id,
            dedupeKey: `help:${place.chatId}:${hourBucket(this.now())}`,
          });
          return handled('help');
        case 'ordine':
          break;
      }
    }

    // risposta a un messaggio del bot: può essere il motivo di un rifiuto
    if (m.text && !cmd && m.reply_to_message?.from?.is_bot) {
      const r = await this.onReplyReason(m, actor, place);
      if (r) return r;
    }

    if (m.voice) return this.onOrder(m, actor, place, 'voice', null);
    const text = orderTextOf(m, this.botUsername);
    if (text !== null) return this.onOrder(m, actor, place, 'text', text);
    return ignored('chatter');
  }

  // --- ordini ----------------------------------------------------------------

  private async onOrder(
    m: TelegramMessage,
    actor: TelegramActor,
    place: TelegramPlace,
    source: 'text' | 'voice',
    text: string | null,
  ): Promise<UpdateOutcome> {
    const { store } = this.d;
    const sender = await store.links.resolveSender(place, actor.telegramUserId);
    if (!sender.groupId) return ignored('chat_not_linked');
    if (!sender.userId) {
      if (await store.contacts.shouldHint(actor.telegramUserId)) {
        await this.notice({ workspaceId: null, place, notice: 'link_hint', replyTo: m.message_id });
        return handled('link_hint');
      }
      return ignored('unknown_person');
    }
    if (!sender.canOrder) {
      await this.notice({
        workspaceId: sender.workspaceId,
        place,
        notice: 'not_allowed',
        replyTo: m.message_id,
        dedupeKey: `not_allowed:${place.chatId}:${actor.telegramUserId}:${hourBucket(this.now())}`,
      });
      return handled('not_allowed');
    }
    if (source === 'voice' && (m.voice?.file_size ?? 0) > TELEGRAM_VOICE_MAX_BYTES) {
      await this.notice({
        workspaceId: sender.workspaceId,
        place,
        notice: 'voice_too_long',
        replyTo: m.message_id,
      });
      return handled('voice_too_large');
    }
    const created = await store.proposals.create({
      place,
      telegramUserId: actor.telegramUserId,
      sourceMessageId: m.message_id,
      source,
      text,
      voiceDurationSeconds: source === 'voice' ? (m.voice?.duration ?? 0) : null,
    });
    if (created.status === 'duplicate') return { status: 'duplicate' };
    if (created.status !== 'ok' || !created.proposal) {
      const notice = ORDER_NOTICE[created.status];
      if (!notice) return ignored(`order_${created.status}`);
      await this.notice({
        workspaceId: sender.workspaceId,
        place,
        notice,
        replyTo: m.message_id,
        clientId: sender.clientId,
      });
      return handled(`order_${created.status}`);
    }
    if (source === 'text') return handled('order_proposed');
    await this.fetchVoice(m, created.proposal.id, created.proposal.workspaceId, place);
    return handled('voice_order_started');
  }

  /** Scarica il vocale, lo mette nello Storage privato e avvia il job di trascrizione (mai trascrive qui). */
  private async fetchVoice(
    m: TelegramMessage,
    proposalId: Id,
    workspaceId: Id,
    place: TelegramPlace,
  ): Promise<void> {
    const { api, audio, store } = this.d;
    const voice = m.voice;
    if (!voice) return;
    const failed = (notice: TelegramNotice) =>
      this.notice({
        workspaceId,
        place,
        notice,
        replyTo: m.message_id,
        // stessa chiave del DB: se la proposta cade dopo, l'avviso non si ripete
        dedupeKey: `transcript_failed:${proposalId}`,
      });
    let path: string | null = null;
    try {
      const file = await api.getFile(voice.file_id);
      if (file.fileSize !== null && file.fileSize > TELEGRAM_VOICE_MAX_BYTES)
        throw new TelegramApiError('bad_request', 'vocale troppo grande');
      const bytes = await api.downloadFile(file.filePath, { maxBytes: TELEGRAM_VOICE_MAX_BYTES });
      const mimeType =
        (voice.mime_type ?? 'audio/ogg').replace(/[^A-Za-z0-9./+-]/g, '').slice(0, 64) || 'audio/ogg';
      path = (await audio.put({ workspaceId, proposalId, audio: bytes, mimeType })).path;
      const started = await store.proposals.startTranscription(proposalId, { storagePath: path, mimeType });
      if (started.status === 'no_transcriber') {
        await failed('no_transcriber');
        await audio.remove(path).catch(() => undefined);
      } else if (started.status === 'stale') {
        await audio.remove(path).catch(() => undefined);
      }
    } catch (e) {
      this.log(
        `vocale della proposta ${proposalId}: ${redactSecrets(e instanceof Error ? e.message : String(e))}`,
      );
      if (path) await audio.remove(path).catch(() => undefined);
      // la proposta resta `transcribing` e `telegram_sweep` la chiude entro 10 minuti; intanto si avvisa subito
      await failed('transcription_failed');
    }
  }

  // --- motivo di un rifiuto (risposta al messaggio del bot) -------------------

  private async onReplyReason(
    m: TelegramMessage,
    actor: TelegramActor,
    place: TelegramPlace,
  ): Promise<UpdateOutcome | null> {
    const replyTo = m.reply_to_message?.message_id;
    if (replyTo === undefined || !m.text) return null;
    const claim = await this.d.store.actions.claimReply(place, replyTo, actor.telegramUserId);
    if (claim.status === 'not_found' || claim.kind !== 'draft_reject_reason') return null;
    if (claim.status !== 'ok') {
      // scaduto o non più in attesa: si dice; "non è tuo" è la chiacchiera di un altro, si ignora
      const notice =
        claim.status === 'expired' || claim.status === 'stale' ? ACTION_NOTICE[claim.status] : null;
      if (notice) await this.notice({ workspaceId: claim.workspaceId, place, notice, replyTo: m.message_id });
      return ignored(`reason_${claim.status}`);
    }
    if (!claim.userId || !claim.workspaceId || !claim.draftId) return ignored('reason_incomplete');
    const reason = m.text.trim().slice(0, TELEGRAM_REJECT_REASON_MAX);
    const r = await this.safeDecide(claim.userId, claim.workspaceId, claim.draftId, {
      action: 'reject',
      reason,
    });
    if (!r.ok) {
      await this.notice({
        workspaceId: claim.workspaceId,
        place,
        notice: 'action_stale',
        replyTo: m.message_id,
      });
      return handled('reject_failed');
    }
    return handled('draft_rejected');
  }

  // -------------------------------------------------------------------------
  // Pulsanti
  // -------------------------------------------------------------------------

  private async onCallback(q: TelegramCallbackQuery): Promise<UpdateOutcome> {
    const { store } = this.d;
    const token = parseTelegramCallbackData(q.data);
    if (!token || q.from.is_bot) return ignored('not_our_button');
    const place: TelegramPlace = q.message
      ? { chatId: q.message.chat.id, messageThreadId: telegramThreadOf(q.message) }
      : { chatId: q.from.id, messageThreadId: null };
    const claim = await store.actions.claim(token, place, q.from.id);
    const answer = (notice: TelegramNotice | null) =>
      store.outbox.enqueueCallbackAnswer({
        workspaceId: claim.workspaceId,
        place,
        callbackQueryId: q.id,
        notice,
      });

    if (claim.status !== 'ok') {
      let notice = ACTION_NOTICE[claim.status] ?? 'action_stale';
      // una bozza di spesa o pubblicazione non si approva da qui, e lo si dice
      if (claim.status === 'not_allowed' && claim.draftId && (await this.requiresCapo(claim.draftId)))
        notice = 'only_in_app';
      // [Accendi Zeno] lo vede tutto il gruppo: chi non è collegato o non ha il ruolo riceve la regola, non "non è tuo"
      if (claim.kind === 'zeno_enable' && (claim.status === 'not_allowed' || claim.status === 'not_linked'))
        notice = 'zeno_only_managers';
      await answer(notice);
      return handled(`action_${claim.status}`);
    }
    if (!claim.userId || !claim.workspaceId) {
      await answer('action_stale');
      return handled('action_incomplete');
    }

    switch (claim.kind) {
      case 'order_go': {
        await this.launchOrder(claim, token);
        await answer(null);
        return handled('order_launched');
      }
      case 'draft_approve_confirm': {
        if (!claim.draftId) {
          await answer('action_stale');
          return handled('action_incomplete');
        }
        const r = await this.safeDecide(claim.userId, claim.workspaceId, claim.draftId, {
          action: 'approve',
        });
        if (!r.ok) {
          // il motivo dell'app (bozza già decisa, qualcuno la sta modificando…) lo vede solo chi ha premuto
          await this.d.api
            .answerCallbackQuery({
              callbackQueryId: q.id,
              text: cleanLine(r.reason, 180) || null,
              showAlert: true,
            })
            .catch(() => undefined);
          return handled('approve_failed');
        }
        await answer(null);
        return handled('draft_approved');
      }
      case 'zeno_enable_confirm': {
        const r = await this.enableZeno(claim, token);
        if (!r.ok) {
          // il motivo dell'app (ruolo cambiato, produzione non ancora attiva…) lo vede solo chi ha premuto
          await this.d.api
            .answerCallbackQuery({
              callbackQueryId: q.id,
              text: cleanLine(r.reason, 180) || null,
              showAlert: true,
            })
            .catch(() => undefined);
          return handled('zeno_enable_failed');
        }
        await answer(null);
        return handled('zeno_enabled');
      }
      default:
        // order_cancel, draft_approve, draft_reject, draft_confirm_cancel, zeno_enable, zeno_enable_cancel: il DB ha già
        // fatto e messo in coda ciò che serve
        await answer(null);
        return handled(`action_${claim.kind ?? 'unknown'}`);
    }
  }

  private async requiresCapo(draftId: Id): Promise<boolean> {
    const d = await this.d.store.views.draft(draftId).catch(() => null);
    return d?.requiresCapo === true;
  }

  /**
   * Dopo Vai: l'ordine parte COME chi ha premuto. La chiave anti-doppione deriva dal token del Vai (che con una
   * sessione non si legge): un membro non può prevedere la chiave di una proposta altrui e occuparla.
   */
  private async launchOrder(claim: TelegramActionClaim, token: string): Promise<void> {
    const { store, actions } = this.d;
    const proposal = claim.proposalId ? await store.proposals.get(claim.proposalId) : null;
    if (!proposal?.text || !claim.userId) return;
    try {
      let outcome: { jobId: Id } | { error: string; refusal?: TelegramLaunchRefusal | null };
      // seconda barriera: ciò che parte è identico a ciò che si è visto, senza caratteri nascosti
      if (hasHiddenChars(proposal.text)) {
        outcome = { error: "il testo contiene caratteri nascosti: riscrivi l'ordine" };
      } else {
        const r = await actions.orderToFury(claim.userId, {
          workspaceId: proposal.workspaceId,
          clientId: proposal.clientId,
          text: proposal.text,
          dedupeKey: `telegram:order:${token}`,
        });
        // con `agent_off_for_client` il DB può offrire [Accendi Zeno] (e lo ricontrolla)
        outcome = r.ok
          ? { jobId: r.jobId }
          : r.refusal
            ? { error: r.reason, refusal: r.refusal }
            : { error: r.reason };
      }
      try {
        await store.proposals.finishLaunch(proposal.id, outcome);
      } catch (e) {
        // il job non è quello di questo ordine (o il DB non lo accetta): la proposta fallisce, non resta in lancio
        this.log(
          `esito del lancio ${proposal.id}: ${redactSecrets(e instanceof Error ? e.message : String(e))}`,
        );
        if ('jobId' in outcome)
          await store.proposals.finishLaunch(proposal.id, { error: "lancio non riuscito: rimanda l'ordine" });
      }
    } catch (e) {
      // esito ignoto (il job potrebbe esistere): resta `launching` e `telegram_sweep` lo risolve dalla chiave
      this.log(
        `lancio della proposta ${proposal.id}: ${redactSecrets(e instanceof Error ? e.message : String(e))}`,
      );
    }
  }

  /**
   * Dopo [Sì] di "Accendo Zeno per <cliente>?": Zeno si accende COME chi ha premuto (stessi controlli dell'app), poi
   * `finish_telegram_zeno_enable` ricontrolla nel DB e ripropone la stessa proposta con [Vai] [Annulla] nuovi. Solo
   * `nick-fury`, solo per il cliente della proposta (dal DB, mai dal messaggio).
   */
  private async enableZeno(
    claim: TelegramActionClaim,
    token: string,
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    const { store, actions } = this.d;
    if (!claim.userId || !claim.workspaceId || !claim.clientId)
      return { ok: false, reason: 'Non è più in attesa.' };
    let r: { ok: true } | { ok: false; reason: string };
    try {
      r = await actions.enableAgentForClient(claim.userId, {
        workspaceId: claim.workspaceId,
        clientId: claim.clientId,
        agentSlug: TELEGRAM_ZENO_SLUG,
      });
    } catch (e) {
      // il dettaglio di un'eccezione (rete, DB) resta nel log: a chi ha premuto una frase fissa
      this.log(
        `accensione di Zeno (proposta ${claim.proposalId}): ${redactSecrets(e instanceof Error ? e.message : String(e))}`,
      );
      r = { ok: false, reason: ZENO_ENABLE_ERROR };
    }
    try {
      const p = await store.proposals.finishZenoEnable(token, r.ok ? { ok: true } : { error: r.reason });
      // il DB non ha riproposto (Zeno ancora spento per lui): non è andata, anche se l'app ha detto sì
      if (r.ok && p.status !== 'pending' && p.status !== 'launching' && p.status !== 'launched')
        return { ok: false, reason: 'Zeno risulta ancora spento: riprova o accendilo dall’app.' };
    } catch (e) {
      this.log(
        `esito dell'accensione di Zeno ${claim.proposalId}: ${redactSecrets(e instanceof Error ? e.message : String(e))}`,
      );
      if (r.ok) return { ok: false, reason: 'Zeno acceso, ma non riesco a riproporre l’ordine: rimandalo.' };
    }
    return r;
  }

  private async safeDecide(
    userId: Id,
    workspaceId: Id,
    draftId: Id,
    decision: { action: 'approve' } | { action: 'reject'; reason: string },
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    // difesa in più: spese e pubblicazioni non si decidono da Telegram, qualunque cosa dica il pulsante
    // se non si riesce a leggere la bozza si rifiuta: nel dubbio non si decide da Telegram
    const d = await this.d.store.views.draft(draftId).catch(() => null);
    if (d?.requiresCapo !== false) return { ok: false, reason: "Si approva solo nell'app." };
    try {
      return await this.d.actions.decideDraft(userId, { workspaceId, draftId, decision });
    } catch (e) {
      const reason = redactSecrets(e instanceof Error ? e.message : String(e));
      this.log(`decisione sulla bozza ${draftId}: ${reason}`);
      return { ok: false, reason };
    }
  }

  // -------------------------------------------------------------------------
  // Coda in uscita
  // -------------------------------------------------------------------------

  /**
   * Svuota la coda: prende i messaggi inviabili ora (ritmo per chat già nel DB), compone il testo dal DB e lo manda.
   * Le risposte ai tocchi partono per prime. Non lancia: un errore di un messaggio non ferma gli altri.
   */
  async drainOutbox(options: { limit?: number; leaseSeconds?: number } = {}): Promise<DrainReport> {
    const report: DrainReport = { sent: 0, edited: 0, answered: 0, retried: 0, dropped: 0, failed: 0 };
    const items = await this.d.store.outbox.claim(options.limit ?? 10, options.leaseSeconds ?? 30);
    const ctx: RenderContext = { reader: this.d.store.views, appUrl: this.appUrl, now: this.now };
    for (const item of items) {
      let result: TelegramDeliveryResult;
      let textHash: string | null = null;
      try {
        const done = await this.deliver(item, ctx);
        result = done.result;
        textHash = done.textHash;
      } catch (e) {
        result = this.errorResult(e, item);
      }
      switch (result.outcome) {
        case 'sent':
          if (item.method === 'send') report.sent += 1;
          else if (item.method === 'edit') report.edited += 1;
          else report.answered += 1;
          break;
        case 'retry':
          report.retried += 1;
          break;
        case 'dropped':
          report.dropped += 1;
          break;
        case 'failed':
          report.failed += 1;
          break;
      }
      try {
        await this.d.store.outbox.complete(item.id, result, textHash);
      } catch (e) {
        this.log(`esito dell'invio ${item.id}: ${redactSecrets(e instanceof Error ? e.message : String(e))}`);
      }
    }
    await this.cleanupAudio().catch(() => undefined);
    return report;
  }

  private async deliver(
    item: TelegramOutboxItem,
    ctx: RenderContext,
  ): Promise<{ result: TelegramDeliveryResult; textHash: string | null }> {
    const { api } = this.d;
    if (item.method === 'answer_callback') {
      if (item.intent.type !== 'callback_answer')
        return { result: { outcome: 'dropped', error: 'intento non valido' }, textHash: null };
      const text = callbackAnswerText(item.intent.notice);
      await api.answerCallbackQuery({ callbackQueryId: item.intent.callbackQueryId, text, showAlert: false });
      return { result: { outcome: 'sent', telegramMessageId: null }, textHash: null };
    }
    const msg = await renderOutboxItem(item, ctx);
    if (!msg)
      return { result: { outcome: 'dropped', error: 'niente da mandare (stato cambiato)' }, textHash: null };

    if (item.method === 'send') {
      const r = await api.sendMessage({
        chatId: item.chatId,
        messageThreadId: item.messageThreadId,
        text: msg.text,
        buttons: msg.buttons,
        replyToMessageId: item.replyToMessageId,
        forceReply: msg.forceReply,
      });
      return { result: { outcome: 'sent', telegramMessageId: r.messageId }, textHash: msg.textHash };
    }

    // modifica: il messaggio da modificare è quello indicato, o (diretta) quello legato allo stato
    let target = item.targetMessageId;
    if (item.intent.type === 'status') {
      const s = await this.d.store.statusMessages.get(item.intent.statusMessageId);
      target = target ?? s?.telegramMessageId ?? null;
      if (s?.textHash && s.textHash === msg.textHash)
        return { result: { outcome: 'dropped', error: 'testo invariato' }, textHash: null };
      if (!target)
        return {
          result: {
            outcome: 'retry',
            retryAfterSeconds: 2,
            error: 'primo invio della diretta non ancora fatto',
          },
          textHash: null,
        };
    }
    if (!target)
      return { result: { outcome: 'dropped', error: 'messaggio da modificare sconosciuto' }, textHash: null };
    await api.editMessageText({
      chatId: item.chatId,
      messageId: target,
      text: msg.text,
      buttons: msg.buttons,
    });
    return { result: { outcome: 'sent', telegramMessageId: target }, textHash: msg.textHash };
  }

  private errorResult(e: unknown, item: TelegramOutboxItem): TelegramDeliveryResult {
    const message = redactSecrets(e instanceof Error ? e.message : String(e));
    if (!(e instanceof TelegramApiError)) {
      this.log(`invio ${item.id}: ${message}`);
      return { outcome: 'failed', error: message, forbidden: false };
    }
    switch (e.code) {
      case 'rate_limited':
        return {
          outcome: 'retry',
          retryAfterSeconds: Math.max(1, Math.min(3600, e.retryAfterSeconds ?? 5)),
          error: message,
        };
      case 'network':
        return {
          outcome: 'retry',
          retryAfterSeconds: Math.min(300, 5 * 2 ** Math.max(0, item.attempts - 1)),
          error: message,
        };
      case 'not_modified':
        return { outcome: 'sent', telegramMessageId: item.targetMessageId };
      case 'message_gone':
        return { outcome: 'dropped', error: message };
      case 'forbidden':
        return { outcome: 'failed', error: message, forbidden: true };
      case 'bad_request':
        return { outcome: 'failed', error: message, forbidden: false };
    }
  }

  // -------------------------------------------------------------------------
  // Scadenze e pulizia
  // -------------------------------------------------------------------------

  /** `telegram_sweep` (scadenze, lanci interrotti, trascrizioni ferme, pulizia) e cancellazione degli audio. */
  async sweep(): Promise<Awaited<ReturnType<TelegramBotStoreFull['sweep']>> & { audioRemoved: number }> {
    const r = await this.d.store.sweep();
    const audioRemoved = await this.cleanupAudio().catch(() => 0);
    return { ...r, audioRemoved };
  }

  /** Cancella gli audio delle proposte che non sono più in trascrizione (l'audio non resta oltre il necessario). */
  async cleanupAudio(): Promise<number> {
    const c = this.d.store.voiceCleanup;
    if (!c) return 0;
    let n = 0;
    for (const a of await c.pending(20)) {
      await this.d.audio.remove(a.path).catch(() => undefined);
      await c.done(a.proposalId);
      n += 1;
    }
    return n;
  }

  // -------------------------------------------------------------------------

  private async notice(input: {
    workspaceId: Id | null;
    place: TelegramPlace;
    notice: TelegramNotice;
    replyTo?: number | null;
    clientId?: Id | null;
    userId?: Id | null;
    dedupeKey?: string | null;
  }): Promise<void> {
    await this.d.store.outbox.enqueueNotice({
      workspaceId: input.workspaceId,
      place: input.place,
      notice: input.notice,
      replyToMessageId: input.replyTo ?? null,
      clientId: input.clientId ?? null,
      userId: input.userId ?? null,
      dedupeKey: input.dedupeKey ?? null,
    });
  }

  private log(line: string): void {
    this.d.onLog?.(redactSecrets(line));
  }
}
