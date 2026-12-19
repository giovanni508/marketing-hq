/**
 * Bot Telegram simulato per le fixture (nessuna rete, nessun token): fa vedere le schermate anche senza backend.
 * Riproduce a grandi linee il servizio vero (docs/TELEGRAM.md): codici monouso, collegamento di persone e gruppi,
 * ordini da testo o vocale con [Vai]/[Annulla], diretta con un messaggio che si aggiorna, bozze con [Approva]/[Rifiuta].
 * Non è il bot vero: niente persistenza, niente tetto per account, notifiche `all` ignorate.
 */
import {
  type MemberRole,
  TELEGRAM_CODE_TTL_MINUTES,
  TELEGRAM_CONFIRM_TTL_MINUTES,
  TELEGRAM_ORDER_TEXT_MAX,
  TELEGRAM_ORDERS_PER_HOUR_DEFAULT,
  TELEGRAM_PROPOSAL_TTL_MINUTES,
  TELEGRAM_VOICE_MAX_SECONDS,
} from '@hq/core/browser';
import {
  DataError,
  type Id,
  type TelegramCodeView,
  type TelegramGroupView,
  type TelegramLinkView,
  type TelegramMemberLinkView,
  type TelegramPhoneSnapshot,
  type TelegramSimButton,
  type TelegramSimChat,
  type TelegramSimInput,
  type TelegramSimMessage,
} from './types.ts';

export const FIXTURE_BOT_USERNAME = 'HqLabSalesBot';
const CODES_PER_HOUR = 10;
const FAILED_CODES_PER_HOUR = 5;

/** Cosa serve al bot finto dal resto delle fixture. */
export interface TelegramHost {
  now(): Date;
  /** La persona che usa l'app adesso. */
  me(): { userId: Id; displayName: string; role: MemberRole };
  members(): { userId: Id; displayName: string; role: MemberRole }[];
  client(clientId: Id): { id: Id; name: string } | undefined;
  /** Capo, oppure assegnato al cliente. */
  isAssigned(userId: Id, clientId: Id): boolean;
  /** Crea una bozza in Approvazioni per il cliente. */
  createDraft(input: { clientId: Id; title: string; agentSlug: string; spend: boolean }): {
    id: Id;
    title: string;
    requiresCapo: boolean;
  };
  /** Stato attuale di una bozza (null = sparita). */
  draftStatus(
    draftId: Id,
  ): 'pending' | 'approved' | 'rejected' | 'edited' | 'executed' | 'expired' | 'failed' | null;
  /** Decide la bozza come la persona (come in app). */
  decideDraft(
    userId: Id,
    draftId: Id,
    decision: { action: 'approve' } | { action: 'reject'; reason: string },
  ): void;
  emit(): void;
}

interface CodeRec {
  kind: 'user' | 'group';
  /** SHA vero nel DB; qui solo in memoria per la durata della demo. */
  code: string;
  userId: Id;
  clientId: Id | null;
  createdAt: number;
  expiresAt: number;
  used: boolean;
}

interface LinkRec {
  userId: Id;
  tgUserId: number;
  username: string;
  firstName: string;
  linkedAt: string;
  lastSeenAt: string | null;
}

interface GroupRec {
  id: Id;
  chatId: number;
  threadId: number | null;
  clientId: Id;
  title: string;
  notify: TelegramGroupView['notify'];
  ordersPerHour: number;
  linkedByUserId: Id;
  linkedAt: string;
}

interface Msg {
  messageId: number;
  fromUserId: Id | null;
  text: string | null;
  voiceSeconds: number | null;
  buttons: TelegramSimButton[][];
  replyToMessageId: number | null;
  forwarded: boolean;
  sentAt: string;
  editedAt: string | null;
}

interface ChatRec {
  chatId: number;
  type: TelegramSimChat['type'];
  title: string;
  threadId: number | null;
  /** Chat privata: di chi. */
  ownerUserId: Id | null;
  messages: Msg[];
  lastId: number;
}

type ActionBody =
  | { kind: 'order_go' | 'order_cancel'; proposalId: string }
  | { kind: 'draft_approve' | 'draft_reject'; draftId: Id }
  | { kind: 'draft_confirm' | 'draft_confirm_cancel'; draftId: Id; origMessageId: number }
  | { kind: 'draft_reject_cancel'; draftId: Id; origMessageId: number };

type ActionRec = {
  token: string;
  chatKey: string;
  messageId: number;
  expiresAt: number;
  used: boolean;
  /** Per chi (null = chiunque possa decidere). */
  forUserId: Id | null;
} & ActionBody;

interface Proposal {
  id: string;
  groupId: Id;
  fromUserId: Id;
  text: string;
  messageId: number;
  chatKey: string;
  createdAt: number;
  status: 'pending' | 'launched' | 'cancelled' | 'expired';
}

interface ReplyWait {
  chatKey: string;
  botMessageId: number;
  userId: Id;
  draftId: Id;
  origMessageId: number;
  expiresAt: number;
}

const key = (chatId: number, threadId: number | null) => `${chatId}:${threadId ?? 0}`;
const hex = (n: number) =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(n)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
const uuid = () => globalThis.crypto.randomUUID();
const snippet = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const clock = (d: Date) =>
  new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(d);

export class FixtureTelegram {
  private readonly links = new Map<Id, LinkRec>();
  private readonly codes: CodeRec[] = [];
  private readonly groups: GroupRec[] = [];
  private readonly chats = new Map<string, ChatRec>();
  private readonly actions = new Map<string, ActionRec>();
  private readonly proposals = new Map<string, Proposal>();
  private readonly replyWaits: ReplyWait[] = [];
  private readonly failedCodes = new Map<number, number[]>();
  private readonly hinted = new Set<number>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private nextGroupChat = 1;
  private deciding = false;

  private readonly host: TelegramHost;
  private actor: ReturnType<TelegramHost['me']> | null = null;

  constructor(host: TelegramHost) {
    this.host = host;
  }

  private who(): ReturnType<TelegramHost['me']> {
    return this.actor ?? this.host.me();
  }
  /** Esegue come l'account finto di un altro membro (solo telefono simulato). */
  as<T>(asUserId: Id | undefined, fn: () => T): T {
    if (!asUserId) return fn();
    const m = this.host.members().find((x) => x.userId === asUserId);
    if (!m) throw new DataError('not_found', 'Persona non trovata nel workspace.');
    this.actor = m;
    try {
      return fn();
    } finally {
      this.actor = null;
    }
  }

  /** Ferma i timer pendenti (test e chiusura della scheda). */
  dispose(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  // ---------------------------------------------------------------- identità finte
  private tgUserIdOf(userId: Id): number {
    const i = this.host.members().findIndex((m) => m.userId === userId);
    return 700_000_001 + Math.max(0, i);
  }
  private nameOf(userId: Id | null): string {
    return this.host.members().find((m) => m.userId === userId)?.displayName ?? 'Qualcuno';
  }
  private roleOf(userId: Id): MemberRole | null {
    return this.host.members().find((m) => m.userId === userId)?.role ?? null;
  }
  private firstName(userId: Id): string {
    return this.nameOf(userId).split(' ')[0] ?? 'Ciao';
  }
  private canManageClient(userId: Id, clientId: Id): boolean {
    const r = this.roleOf(userId);
    return r === 'capo' || (r === 'manager' && this.host.isAssigned(userId, clientId));
  }
  private canOperate(userId: Id, clientId: Id): boolean {
    const r = this.roleOf(userId);
    if (!r || r === 'viewer') return false;
    return r === 'capo' || this.host.isAssigned(userId, clientId);
  }
  private nowMs() {
    return this.host.now().getTime();
  }
  private iso() {
    return this.host.now().toISOString();
  }
  private after(ms: number, fn: () => void) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
      this.host.emit();
    }, ms);
    this.timers.add(t);
  }

  // ---------------------------------------------------------------- collegamenti e codici
  getMyLink(): TelegramLinkView {
    const me = this.who();
    const l = this.links.get(me.userId);
    return {
      linked: !!l,
      telegramUsername: l?.username ?? null,
      telegramFirstName: l?.firstName ?? null,
      linkedAt: l?.linkedAt ?? null,
      botUsername: FIXTURE_BOT_USERNAME,
      canLink: me.role !== 'viewer',
    };
  }

  private issue(kind: 'user' | 'group', clientId: Id | null): TelegramCodeView {
    const me = this.who();
    const t = this.nowMs();
    const hourAgo = t - 3_600_000;
    if (this.codes.filter((c) => c.userId === me.userId && c.createdAt > hourAgo).length >= CODES_PER_HOUR)
      throw new DataError('blocked', 'Hai generato troppi codici nell’ultima ora: riprova più tardi.');
    // i codici precedenti non usati dello stesso tipo scadono
    for (const c of this.codes)
      if (c.userId === me.userId && c.kind === kind && c.clientId === clientId && !c.used && c.expiresAt > t)
        c.expiresAt = t;
    const code = hex(10);
    this.codes.push({
      kind,
      code,
      userId: me.userId,
      clientId,
      createdAt: t,
      expiresAt: t + TELEGRAM_CODE_TTL_MINUTES * 60_000,
      used: false,
    });
    return {
      kind,
      code,
      expiresAt: new Date(t + TELEGRAM_CODE_TTL_MINUTES * 60_000).toISOString(),
      deepLink: `https://t.me/${FIXTURE_BOT_USERNAME}?${kind === 'user' ? 'start' : 'startgroup'}=${code}`,
      command: kind === 'user' ? `/start ${code}` : `/collega ${code}`,
    };
  }
  createUserCode(): TelegramCodeView {
    if (this.who().role === 'viewer')
      throw new DataError('forbidden', 'Il ruolo Viewer è di sola lettura: non può collegare Telegram.');
    return this.issue('user', null);
  }
  createGroupCode(clientId: Id): TelegramCodeView {
    const me = this.who();
    if (!this.host.client(clientId)) throw new DataError('not_found', 'Cliente non trovato.');
    if (!this.canManageClient(me.userId, clientId))
      throw new DataError('forbidden', 'Solo il Capo o un Manager assegnato può collegare un gruppo.');
    return this.issue('group', clientId);
  }

  unlinkMy(): void {
    this.dropLink(this.who().userId);
  }
  unlinkMember(userId: Id): void {
    if (this.who().role !== 'capo')
      throw new DataError('forbidden', 'Solo il Capo può scollegare un’altra persona.');
    this.dropLink(userId);
  }
  private dropLink(userId: Id) {
    this.links.delete(userId);
    // i pulsanti riservati a quella persona scadono subito
    for (const a of this.actions.values()) if (a.forUserId === userId) a.used = true;
  }
  listLinks(): TelegramMemberLinkView[] {
    const me = this.who();
    return [...this.links.values()]
      .filter((l) => me.role === 'capo' || l.userId === me.userId)
      .map((l) => ({
        userId: l.userId,
        displayName: this.nameOf(l.userId),
        telegramUsername: l.username,
        linkedAt: l.linkedAt,
        lastSeenAt: l.lastSeenAt,
        canUnlink: me.role === 'capo' || l.userId === me.userId,
      }));
  }

  // ---------------------------------------------------------------- gruppi
  private groupView(g: GroupRec): TelegramGroupView {
    const me = this.who();
    return {
      id: g.id,
      clientId: g.clientId,
      clientName: this.host.client(g.clientId)?.name ?? 'Cliente',
      title: g.title,
      isTopic: g.threadId != null,
      notify: g.notify,
      ordersPerHour: g.ordersPerHour,
      linkedByName: this.nameOf(g.linkedByUserId),
      linkedAt: g.linkedAt,
      canManage: this.canManageClient(me.userId, g.clientId),
    };
  }
  listGroups(clientId?: Id | null): TelegramGroupView[] {
    return this.groups.filter((g) => !clientId || g.clientId === clientId).map((g) => this.groupView(g));
  }
  private groupById(groupId: Id): GroupRec {
    const g = this.groups.find((x) => x.id === groupId);
    if (!g) throw new DataError('not_found', 'Gruppo non trovato.');
    return g;
  }
  unlinkGroup(groupId: Id): void {
    const g = this.groupById(groupId);
    const me = this.who();
    if (!this.canManageClient(me.userId, g.clientId))
      throw new DataError('forbidden', 'Solo il Capo o un Manager assegnato può scollegare il gruppo.');
    this.removeGroup(g, me.userId);
  }
  private removeGroup(g: GroupRec, byUserId: Id) {
    this.groups.splice(this.groups.indexOf(g), 1);
    const k = key(g.chatId, g.threadId);
    for (const p of this.proposals.values())
      if (p.chatKey === k && p.status === 'pending') p.status = 'cancelled';
    for (const a of this.actions.values()) if (a.chatKey === k) a.used = true;
    const name = this.host.client(g.clientId)?.name ?? 'cliente';
    this.say(k, `Gruppo scollegato da ${name} (da ${this.nameOf(byUserId)}).`);
  }
  updateGroup(
    groupId: Id,
    patch: { notify?: TelegramGroupView['notify']; ordersPerHour?: number },
  ): TelegramGroupView {
    const g = this.groupById(groupId);
    if (!this.canManageClient(this.who().userId, g.clientId))
      throw new DataError('forbidden', 'Solo il Capo o un Manager assegnato può cambiare le impostazioni.');
    if (patch.ordersPerHour != null) {
      if (!Number.isInteger(patch.ordersPerHour) || patch.ordersPerHour < 1 || patch.ordersPerHour > 60)
        throw new DataError('invalid', 'Il tetto di ordini all’ora va da 1 a 60.');
      g.ordersPerHour = patch.ordersPerHour;
    }
    if (patch.notify) g.notify = patch.notify;
    return this.groupView(g);
  }

  // ---------------------------------------------------------------- telefono
  private chatFor(k: string): ChatRec {
    const c = this.chats.get(k);
    if (!c) throw new DataError('not_found', 'Chat non trovata.');
    return c;
  }
  private privateChat(userId: Id): ChatRec {
    const tg = this.tgUserIdOf(userId);
    const k = key(tg, null);
    let c = this.chats.get(k);
    if (!c) {
      c = {
        chatId: tg,
        type: 'private',
        title: 'HQ Lab (bot)',
        threadId: null,
        ownerUserId: userId,
        messages: [],
        lastId: 0,
      };
      this.chats.set(k, c);
      this.say(
        k,
        'Ciao! Sono il bot di HQ Lab. Per collegarti scrivi qui il comando che vedi in Team → Telegram (/start e il codice). Dopo, gli ordini si mandano nei gruppi dei clienti.',
      );
    }
    return c;
  }

  private viewMsg(m: Msg, viewer: Id): TelegramSimMessage {
    return {
      messageId: m.messageId,
      from:
        m.fromUserId == null
          ? { kind: 'bot' }
          : { kind: 'person', name: this.nameOf(m.fromUserId), me: m.fromUserId === viewer },
      text: m.text,
      voiceSeconds: m.voiceSeconds,
      buttons: m.buttons,
      replyToMessageId: m.replyToMessageId,
      forwarded: m.forwarded,
      sentAt: m.sentAt,
      editedAt: m.editedAt,
    };
  }

  getPhone(): TelegramPhoneSnapshot {
    const me = this.who();
    const priv = this.privateChat(me.userId);
    this.touch(me.userId);
    const chats: TelegramSimChat[] = [
      priv,
      ...[...this.chats.values()].filter((c) => c.type !== 'private'),
    ].map((c) => ({
      chatId: c.chatId,
      type: c.type,
      title: c.title,
      threadId: c.threadId,
      linkedClientId:
        this.groups.find((g) => g.chatId === c.chatId && g.threadId === c.threadId)?.clientId ?? null,
      messages: c.messages.map((m) => this.viewMsg(m, me.userId)),
    }));
    return {
      botUsername: FIXTURE_BOT_USERNAME,
      me: { telegramUserId: this.tgUserIdOf(me.userId), firstName: this.firstName(me.userId) },
      chats,
      transcriberOnline: true,
    };
  }
  private touch(userId: Id) {
    const l = this.links.get(userId);
    if (l) l.lastSeenAt = this.iso();
  }

  newGroup(input: { title: string; forum?: boolean }): TelegramSimChat {
    const title = input.title.trim();
    if (!title) throw new DataError('invalid', 'Dai un nome al gruppo.');
    if (title.length > 64)
      throw new DataError('invalid', 'Il nome del gruppo è troppo lungo (massimo 64 caratteri).');
    const chatId = -1_000_000_000_000 - this.nextGroupChat++;
    const forum = !!input.forum;
    const mk = (threadId: number | null, t: string): ChatRec => ({
      chatId,
      type: forum ? 'supergroup' : 'group',
      title: t,
      threadId,
      ownerUserId: null,
      messages: [],
      lastId: 0,
    });
    const general = mk(null, title);
    this.chats.set(key(chatId, null), general);
    if (forum) this.chats.set(key(chatId, 2), mk(2, `${title} · Argomento`));
    this.host.emit();
    return {
      chatId,
      type: general.type,
      title: general.title,
      threadId: null,
      linkedClientId: null,
      messages: general.messages.map((m) => this.viewMsg(m, this.who().userId)),
    };
  }
  // ---------------------------------------------------------------- messaggi
  private push(
    c: ChatRec,
    p: {
      fromUserId: Id | null;
      text: string | null;
      voiceSeconds?: number | null;
      buttons?: TelegramSimButton[][];
      replyTo?: number | null;
      forwarded?: boolean;
    },
  ): Msg {
    const m: Msg = {
      messageId: ++c.lastId,
      fromUserId: p.fromUserId,
      text: p.text,
      voiceSeconds: p.voiceSeconds ?? null,
      buttons: p.buttons ?? [],
      replyToMessageId: p.replyTo ?? null,
      forwarded: p.forwarded ?? false,
      sentAt: this.iso(),
      editedAt: null,
    };
    c.messages.push(m);
    return m;
  }
  private say(
    k: string,
    text: string,
    buttons: TelegramSimButton[][] = [],
    replyTo: number | null = null,
  ): Msg {
    return this.push(this.chatFor(k), { fromUserId: null, text, buttons, replyTo });
  }
  private edit(k: string, messageId: number, text: string, buttons: TelegramSimButton[][] = []) {
    const m = this.chatFor(k).messages.find((x) => x.messageId === messageId);
    if (!m) return;
    m.text = text;
    m.buttons = buttons;
    m.editedAt = this.iso();
  }
  private action(
    k: string,
    messageId: number,
    ttlMin: number,
    forUserId: Id | null,
    rest: ActionBody,
  ): string {
    const token = hex(16);
    this.actions.set(token, {
      token,
      chatKey: k,
      messageId,
      expiresAt: this.nowMs() + ttlMin * 60_000,
      used: false,
      forUserId,
      ...rest,
    } as ActionRec);
    return `hq:${token}`;
  }
  private btn(text: string, callbackData: string): TelegramSimButton {
    return { text, callbackData, url: null };
  }
  private link(text: string, url: string): TelegramSimButton {
    return { text, callbackData: null, url };
  }

  // ---------------------------------------------------------------- invio dal telefono
  send(input: TelegramSimInput): TelegramPhoneSnapshot {
    const me = this.who();
    this.privateChat(me.userId);
    const k = key(input.chatId, input.threadId ?? null);
    const c = this.chatFor(k);
    if (c.type === 'private' && c.ownerUserId !== me.userId)
      throw new DataError('forbidden', 'Questa chat privata è di un’altra persona.');
    this.touch(me.userId);
    const replyTo = 'replyToMessageId' in input ? (input.replyToMessageId ?? null) : null;
    if ('voice' in input) {
      const seconds = Math.max(1, Math.round(input.voice.seconds));
      const m = this.push(c, {
        fromUserId: me.userId,
        text: null,
        voiceSeconds: seconds,
        forwarded: !!input.forwarded,
      });
      if (!input.forwarded) this.onVoice(k, c, me.userId, m, seconds, input.voice.transcript);
    } else {
      const text = input.text.trim();
      if (!text) throw new DataError('invalid', 'Scrivi un messaggio.');
      const m = this.push(c, {
        fromUserId: me.userId,
        text,
        replyTo: replyTo,
        forwarded: !!input.forwarded,
      });
      if (!input.forwarded) this.onText(k, c, me.userId, m, text);
    }
    this.host.emit();
    return this.getPhone();
  }

  private hint(k: string, tg: number) {
    if (this.hinted.has(tg)) return;
    this.hinted.add(tg);
    this.say(k, 'Non ti conosco ancora: collega il tuo account dall’app (Team → Telegram).');
  }

  private onText(k: string, c: ChatRec, userId: Id, m: Msg, text: string) {
    const tg = this.tgUserIdOf(userId);
    const cmd = /^\/([a-zA-Z]+)(?:@(\w+))?(?:\s+([\s\S]*))?$/.exec(text);
    const rest = cmd?.[3]?.trim() ?? '';
    const name = cmd?.[1]?.toLowerCase();
    const forMe = !cmd?.[2] || cmd[2].toLowerCase() === FIXTURE_BOT_USERNAME.toLowerCase();

    // una risposta a un messaggio del bot che aspetta un motivo di rifiuto
    const wait = this.replyWaits.find(
      (w) => w.chatKey === k && w.userId === userId && w.botMessageId === m.replyToMessageId,
    );
    if (wait) return this.finishReject(wait, text);

    if (cmd && forMe) {
      if (name === 'start') return this.cmdStart(k, c, userId, rest);
      if (name === 'collega') return this.cmdLink(k, c, userId, rest);
      if (name === 'scollega') return this.cmdUnlink(k, c, userId);
      if (name === 'aiuto')
        return void this.say(
          k,
          'Comandi: /ordine <cosa fare> · un vocale · /collega <codice> · /scollega · /aiuto',
        );
      if (name === 'ordine') return this.order(k, c, userId, m, rest);
      return;
    }
    const mention = new RegExp(`^@${FIXTURE_BOT_USERNAME}\\b\\s*([\\s\\S]*)$`, 'i').exec(text);
    if (mention && c.type !== 'private') return this.order(k, c, userId, m, mention[1]?.trim() ?? '');
    if (c.type === 'private') {
      if (!this.links.has(userId)) return this.hint(k, tg);
      this.say(
        k,
        'Gli ordini si mandano nel gruppo di un cliente: scrivi /ordine seguito da cosa fare, o manda un vocale. /aiuto per i comandi.',
      );
    }
    // nei gruppi ogni altro messaggio si ignora
  }

  private recentFailures(tg: number): number {
    const t = this.nowMs() - 3_600_000;
    const list = (this.failedCodes.get(tg) ?? []).filter((x) => x > t);
    this.failedCodes.set(tg, list);
    return list.length;
  }
  private codeFail(tg: number) {
    this.failedCodes.set(tg, [...(this.failedCodes.get(tg) ?? []), this.nowMs()]);
  }
  private findCode(
    raw: string,
    kind: 'user' | 'group',
    userId: Id,
  ): { ok: true; rec: CodeRec } | { ok: false; reason: string } {
    const rec = this.codes.find((x) => x.code === raw.toLowerCase());
    if (!rec || rec.userId !== userId) return { ok: false, reason: 'Codice non valido.' };
    if (rec.kind !== kind)
      return {
        ok: false,
        reason: kind === 'user' ? 'Questo codice va usato nel gruppo.' : 'Questo codice va usato in privato.',
      };
    if (rec.used) return { ok: false, reason: 'Codice non valido.' };
    if (rec.expiresAt <= this.nowMs())
      return { ok: false, reason: 'Codice scaduto: generane uno nuovo dall’app.' };
    return { ok: true, rec };
  }

  private cmdStart(k: string, c: ChatRec, userId: Id, code: string) {
    const tg = this.tgUserIdOf(userId);
    if (c.type !== 'private') return void this.say(k, 'Questo codice va usato in privato.');
    if (!code) {
      if (this.links.has(userId))
        return void this.say(k, `Sei già collegato, ${this.firstName(userId)}. /aiuto per i comandi.`);
      return this.hint(k, tg);
    }
    if (this.recentFailures(tg) >= FAILED_CODES_PER_HOUR)
      return void this.say(k, 'Troppi tentativi: riprova tra un’ora.');
    const r = this.findCode(code, 'user', userId);
    if (!r.ok) {
      this.codeFail(tg);
      return void this.say(k, r.reason);
    }
    if (this.roleOf(userId) === 'viewer') return void this.say(k, 'Non hai il ruolo per farlo.');
    r.rec.used = true;
    const first = this.firstName(userId);
    this.links.set(userId, {
      userId,
      tgUserId: tg,
      username: first.toLowerCase().replace(/[^a-z0-9]/g, ''),
      firstName: first,
      linkedAt: this.iso(),
      lastSeenAt: this.iso(),
    });
    this.say(k, `Fatto, ${first}: da ora i tuoi ordini partono come te.`);
  }

  private cmdLink(k: string, c: ChatRec, userId: Id, code: string) {
    const tg = this.tgUserIdOf(userId);
    if (c.type === 'private') return void this.say(k, 'Questo codice va usato nel gruppo.');
    if (!this.links.has(userId)) return this.hint(k, tg);
    if (!code)
      return void this.say(k, 'Scrivi /collega seguito dal codice che vedi nella scheda del cliente.');
    if (this.recentFailures(tg) >= FAILED_CODES_PER_HOUR)
      return void this.say(k, 'Troppi tentativi: riprova tra un’ora.');
    const r = this.findCode(code, 'group', userId);
    if (!r.ok) {
      this.codeFail(tg);
      return void this.say(k, r.reason);
    }
    const clientId = r.rec.clientId;
    const client = clientId ? this.host.client(clientId) : undefined;
    if (!clientId || !client) return void this.say(k, 'Codice non valido.');
    if (!this.canManageClient(userId, clientId)) return void this.say(k, 'Non hai il ruolo per farlo.');
    if (this.groups.some((g) => g.chatId === c.chatId && g.threadId === c.threadId))
      return void this.say(k, 'Questo gruppo è già collegato.');
    if (this.groups.some((g) => g.clientId === clientId))
      return void this.say(k, `${client.name} ha già un gruppo: scollegalo dall’app.`);
    r.rec.used = true;
    this.groups.push({
      id: uuid(),
      chatId: c.chatId,
      threadId: c.threadId,
      clientId,
      title: c.title,
      notify: 'orders',
      ordersPerHour: TELEGRAM_ORDERS_PER_HOUR_DEFAULT,
      linkedByUserId: userId,
      linkedAt: this.iso(),
    });
    this.say(
      k,
      `Questo gruppo ora è di ${client.name}. Mandate un vocale o /ordine seguito da cosa fare: lo passo a Zeno.`,
    );
  }

  private cmdUnlink(k: string, c: ChatRec, userId: Id) {
    const g = this.groups.find((x) => x.chatId === c.chatId && x.threadId === c.threadId);
    if (!g) return void this.say(k, 'Questo gruppo non è collegato a nessun cliente.');
    if (!this.canManageClient(userId, g.clientId)) return void this.say(k, 'Non hai il ruolo per farlo.');
    this.removeGroup(g, userId);
  }

  // ---------------------------------------------------------------- ordini
  /** Controlli comuni a testo e vocale; restituisce il gruppo se si può procedere. */
  private orderGate(k: string, c: ChatRec, userId: Id): GroupRec | null {
    const tg = this.tgUserIdOf(userId);
    if (c.type === 'private') {
      this.say(k, 'Gli ordini si mandano nel gruppo di un cliente.');
      return null;
    }
    const g = this.groups.find((x) => x.chatId === c.chatId && x.threadId === c.threadId);
    if (!g) {
      this.say(
        k,
        'Questo gruppo non è collegato a un cliente. Un Capo o un Manager lo collega con /collega e il codice della scheda cliente.',
      );
      return null;
    }
    if (!this.links.has(userId)) {
      this.hint(k, tg);
      return null;
    }
    if (!this.canOperate(userId, g.clientId)) {
      this.say(k, 'Non hai il ruolo per farlo.');
      return null;
    }
    const hourAgo = this.nowMs() - 3_600_000;
    const recent = [...this.proposals.values()].filter(
      (p) => p.groupId === g.id && p.createdAt > hourAgo,
    ).length;
    if (recent >= g.ordersPerHour) {
      this.say(k, 'Troppi ordini nell’ultima ora per questo gruppo.');
      return null;
    }
    return g;
  }

  private order(k: string, c: ChatRec, userId: Id, m: Msg, text: string) {
    const g = this.orderGate(k, c, userId);
    if (!g) return;
    if (!text) return void this.say(k, 'Scrivi cosa fare dopo /ordine.', [], m.messageId);
    if (text.length > TELEGRAM_ORDER_TEXT_MAX)
      return void this.say(
        k,
        `Ordine troppo lungo (max ${TELEGRAM_ORDER_TEXT_MAX} caratteri).`,
        [],
        m.messageId,
      );
    this.propose(k, g, userId, text, m.messageId);
  }

  private propose(k: string, g: GroupRec, userId: Id, text: string, replyTo: number, existing?: Msg) {
    const clientName = this.host.client(g.clientId)?.name ?? 'il cliente';
    const id = uuid();
    const body = `Ho capito: «${text}». Lo passo a Zeno per ${clientName}?`;
    const msg = existing ?? this.say(k, body, [], replyTo);
    const go = this.action(k, msg.messageId, TELEGRAM_PROPOSAL_TTL_MINUTES, userId, {
      kind: 'order_go',
      proposalId: id,
    });
    const no = this.action(k, msg.messageId, TELEGRAM_PROPOSAL_TTL_MINUTES, userId, {
      kind: 'order_cancel',
      proposalId: id,
    });
    const buttons = [[this.btn('Vai', go), this.btn('Annulla', no)]];
    if (existing) this.edit(k, msg.messageId, body, buttons);
    else msg.buttons = buttons;
    this.proposals.set(id, {
      id,
      groupId: g.id,
      fromUserId: userId,
      text,
      messageId: msg.messageId,
      chatKey: k,
      createdAt: this.nowMs(),
      status: 'pending',
    });
  }

  private onVoice(k: string, c: ChatRec, userId: Id, m: Msg, seconds: number, transcript: string) {
    const g = this.orderGate(k, c, userId);
    if (!g) return;
    if (seconds > TELEGRAM_VOICE_MAX_SECONDS)
      return void this.say(
        k,
        `Vocale troppo lungo (max ${TELEGRAM_VOICE_MAX_SECONDS / 60} minuti).`,
        [],
        m.messageId,
      );
    if (m.forwarded) return;
    const waiting = this.say(k, 'Sto ascoltando il vocale…', [], m.messageId);
    this.after(1800, () => {
      const t = transcript.trim();
      if (!t)
        return this.edit(
          k,
          waiting.messageId,
          'Non sono riuscito a capire il vocale: scrivilo con /ordine …',
        );
      if (t.length > TELEGRAM_ORDER_TEXT_MAX)
        return this.edit(
          k,
          waiting.messageId,
          `Ordine troppo lungo (max ${TELEGRAM_ORDER_TEXT_MAX} caratteri).`,
        );
      this.propose(k, g, userId, t, m.messageId, waiting);
    });
  }

  // ---------------------------------------------------------------- pulsanti
  /** Come Telegram: se il tocco non vale, il bot risponde con un avviso (`toast`) e non cambia nulla. */
  press(input: {
    chatId: number;
    messageId: number;
    callbackData: string;
    threadId?: number | null;
  }): TelegramPhoneSnapshot {
    try {
      return { ...this.pressInner(input), toast: null };
    } catch (e) {
      if (e instanceof DataError) return { ...this.getPhone(), toast: e.message };
      throw e;
    }
  }

  private pressInner(input: {
    chatId: number;
    messageId: number;
    callbackData: string;
    threadId?: number | null;
  }): TelegramPhoneSnapshot {
    const me = this.who();
    this.privateChat(me.userId);
    this.touch(me.userId);
    if (!input.callbackData.startsWith('hq:')) throw new DataError('invalid', 'Pulsante non valido.');
    const a = this.actions.get(input.callbackData.slice(3));
    if (!a) throw new DataError('not_found', 'Pulsante non valido.');
    if (!this.chats.has(a.chatKey) || a.messageId !== input.messageId)
      throw new DataError('invalid', 'Pulsante non valido.');
    if (a.used) throw new DataError('conflict', 'Già usato.');
    if (a.expiresAt <= this.nowMs()) throw new DataError('conflict', 'Scaduto.');
    if (!this.links.has(me.userId))
      throw new DataError('forbidden', 'Collega prima il tuo account Telegram.');
    if (a.forUserId && a.forUserId !== me.userId && !(a.kind.startsWith('order_') && me.role === 'capo'))
      throw new DataError('forbidden', 'Non è tuo.');
    switch (a.kind) {
      case 'order_go':
      case 'order_cancel':
        this.pressOrder(a, me.userId);
        break;
      case 'draft_approve':
      case 'draft_reject':
        this.pressDraft(a, me.userId);
        break;
      case 'draft_confirm':
        this.confirmDraft(a, me.userId);
        break;
      case 'draft_confirm_cancel':
      case 'draft_reject_cancel':
        this.cancelDraftStep(a);
        break;
    }
    this.host.emit();
    return this.getPhone();
  }

  private consumeSiblings(k: string, messageId: number) {
    for (const x of this.actions.values()) if (x.chatKey === k && x.messageId === messageId) x.used = true;
  }

  private pressOrder(a: ActionRec & { proposalId: string }, userId: Id) {
    const p = this.proposals.get(a.proposalId);
    if (p?.status !== 'pending') throw new DataError('conflict', 'Non è più in attesa.');
    this.consumeSiblings(a.chatKey, a.messageId);
    const g = this.groups.find((x) => x.id === p.groupId);
    if (!g) {
      p.status = 'cancelled';
      throw new DataError('conflict', 'Il gruppo non è più collegato.');
    }
    const clientName = this.host.client(g.clientId)?.name ?? 'il cliente';
    if (a.kind === 'order_cancel') {
      p.status = 'cancelled';
      return this.edit(a.chatKey, p.messageId, `Annullato da ${this.nameOf(userId)}.`);
    }
    if (!this.canOperate(p.fromUserId, g.clientId)) {
      p.status = 'cancelled';
      return this.edit(
        a.chatKey,
        p.messageId,
        'Non partito: chi ha mandato l’ordine non può più operare su questo cliente.',
      );
    }
    p.status = 'launched';
    this.edit(a.chatKey, p.messageId, `Partito: Zeno è al lavoro per ${clientName}.`);
    this.startLive(a.chatKey, g, p, userId);
  }

  /** Messaggio di stato in diretta: sempre lo stesso, modificato a ogni passo. */
  private startLive(k: string, g: GroupRec, p: Proposal, byUserId: Id) {
    const clientName = this.host.client(g.clientId)?.name ?? 'il cliente';
    const who = this.nameOf(p.fromUserId);
    const lines: { who: string; state: string; note: string }[] = [
      { who: 'Zeno', state: 'al lavoro', note: 'Leggo l’ordine e preparo la catena.' },
    ];
    const render = () =>
      [
        `Ordine di ${who} per ${clientName}`,
        `«${snippet(p.text, 140)}»`,
        '',
        ...lines.map((l) => `${l.who} · ${l.state} - ${snippet(l.note, 140)}`),
        '',
        `Aggiornato alle ${clock(this.host.now())}`,
      ].join('\n');
    const live: TelegramSimButton[][] = [[this.link('Apri in Live', '/live')]];
    const status = this.say(k, render(), live);
    const step = (ms: number, fn: () => void) =>
      this.after(ms, () => {
        fn();
        this.edit(k, status.messageId, render(), live);
      });
    step(2500, () => {
      lines[0] = { who: 'Zeno', state: 'al lavoro', note: 'Preparo la catena: Teo, poi Kai.' };
      lines.push({ who: 'Teo', state: 'al lavoro', note: 'Studio il cliente e i concorrenti.' });
    });
    step(5500, () => {
      lines[1] = { who: 'Teo', state: 'fatto', note: 'Report pronto.' };
      lines.push({ who: 'Kai', state: 'al lavoro', note: 'Scrivo le proposte.' });
    });
    step(8500, () => {
      lines[2] = { who: 'Kai', state: 'attende l’ok', note: 'Bozze pronte.' };
    });
    this.after(9500, () => {
      const plain = this.host.createDraft({
        clientId: g.clientId,
        title: `Da Telegram: ${snippet(p.text, 60)}`,
        agentSlug: 'tony-stark',
        spend: false,
      });
      const spend = this.host.createDraft({
        clientId: g.clientId,
        title: 'Creatività statiche per Meta (2,50 €)',
        agentSlug: 'tony-stark',
        spend: true,
      });
      this.draftReady(k, plain, 'Kai', false);
      this.draftReady(k, spend, 'Kai', true);
      this.say(k, `Fatto: l’ordine per ${clientName} è concluso. Bozze da vedere: 2.`, live);
      this.edit(k, status.messageId, render(), live);
      void byUserId;
    });
  }

  private draftReady(
    k: string,
    d: { id: Id; title: string; requiresCapo: boolean },
    hero: string,
    onlyApp: boolean,
  ) {
    const open = this.link('Apri nell’app', '/approvazioni');
    const msg = this.say(
      k,
      `Bozza pronta: ${snippet(d.title, 120)} (${hero}).${onlyApp ? ' Si approva solo nell’app.' : ''}`,
    );
    if (onlyApp || d.requiresCapo) {
      msg.buttons = [[open]];
      return;
    }
    const ap = this.action(k, msg.messageId, 72, null, { kind: 'draft_approve', draftId: d.id });
    const rj = this.action(k, msg.messageId, 72, null, { kind: 'draft_reject', draftId: d.id });
    msg.buttons = [[open], [this.btn('Approva', ap), this.btn('Rifiuta', rj)]];
  }

  private draftStillOpen(draftId: Id): boolean {
    return this.host.draftStatus(draftId) === 'pending';
  }

  private pressDraft(a: ActionRec & { draftId: Id }, userId: Id) {
    if (!this.draftStillOpen(a.draftId)) {
      this.consumeSiblings(a.chatKey, a.messageId);
      throw new DataError('conflict', 'Già decisa nell’app.');
    }
    const role = this.roleOf(userId);
    const gr = this.groups.find((g) => key(g.chatId, g.threadId) === a.chatKey);
    const allowed =
      role === 'capo' || (role === 'manager' && gr != null && this.host.isAssigned(userId, gr.clientId));
    if (!allowed) throw new DataError('forbidden', 'Non hai il ruolo per farlo.');
    // il primo tocco non si consuma: apre il messaggio di conferma solo per chi ha premuto
    const title = this.titleFromMessage(a.chatKey, a.messageId);
    if (a.kind === 'draft_approve') {
      const msg = this.say(a.chatKey, `Sicuro di approvare «${title}»?`, [], a.messageId);
      const yes = this.action(a.chatKey, msg.messageId, TELEGRAM_CONFIRM_TTL_MINUTES, userId, {
        kind: 'draft_confirm',
        draftId: a.draftId,
        origMessageId: a.messageId,
      });
      const no = this.action(a.chatKey, msg.messageId, TELEGRAM_CONFIRM_TTL_MINUTES, userId, {
        kind: 'draft_confirm_cancel',
        draftId: a.draftId,
        origMessageId: a.messageId,
      });
      msg.buttons = [[this.btn('Sì, approva', yes), this.btn('Annulla', no)]];
    } else {
      const msg = this.say(
        a.chatKey,
        `Perché rifiuti «${title}»? Rispondi a questo messaggio con il motivo.`,
        [],
        a.messageId,
      );
      const no = this.action(a.chatKey, msg.messageId, TELEGRAM_CONFIRM_TTL_MINUTES, userId, {
        kind: 'draft_reject_cancel',
        draftId: a.draftId,
        origMessageId: a.messageId,
      });
      msg.buttons = [[this.btn('Annulla', no)]];
      this.replyWaits.push({
        chatKey: a.chatKey,
        botMessageId: msg.messageId,
        userId,
        draftId: a.draftId,
        origMessageId: a.messageId,
        expiresAt: this.nowMs() + TELEGRAM_CONFIRM_TTL_MINUTES * 60_000,
      });
    }
  }

  private titleFromMessage(k: string, messageId: number): string {
    const t = this.chatFor(k).messages.find((x) => x.messageId === messageId)?.text ?? '';
    return /^Bozza pronta: (.*?) \(/.exec(t)?.[1] ?? 'questa bozza';
  }

  private confirmDraft(a: ActionRec & { draftId: Id; origMessageId: number }, userId: Id) {
    this.consumeSiblings(a.chatKey, a.messageId);
    if (!this.draftStillOpen(a.draftId)) throw new DataError('conflict', 'Già decisa nell’app.');
    this.decide(userId, a.draftId, { action: 'approve' });
    this.edit(a.chatKey, a.messageId, 'Approvata.');
    this.edit(a.chatKey, a.origMessageId, `Bozza approvata da ${this.nameOf(userId)}.`);
    this.consumeSiblings(a.chatKey, a.origMessageId);
  }

  private decide(userId: Id, draftId: Id, d: { action: 'approve' } | { action: 'reject'; reason: string }) {
    this.deciding = true;
    try {
      this.host.decideDraft(userId, draftId, d);
    } finally {
      this.deciding = false;
    }
  }

  private cancelDraftStep(a: ActionRec & { origMessageId: number }) {
    this.consumeSiblings(a.chatKey, a.messageId);
    this.edit(a.chatKey, a.messageId, 'Va bene, non cambio nulla.');
    const i = this.replyWaits.findIndex((w) => w.botMessageId === a.messageId && w.chatKey === a.chatKey);
    if (i >= 0) this.replyWaits.splice(i, 1);
  }

  private finishReject(w: ReplyWait, reason: string) {
    this.replyWaits.splice(this.replyWaits.indexOf(w), 1);
    if (w.expiresAt <= this.nowMs()) return void this.say(w.chatKey, 'Scaduto.');
    const r = reason.trim().slice(0, 1000);
    if (!r) return void this.say(w.chatKey, 'Serve un motivo per rifiutare.', [], w.botMessageId);
    if (!this.draftStillOpen(w.draftId)) return void this.say(w.chatKey, 'Già decisa nell’app.');
    this.consumeSiblings(w.chatKey, w.botMessageId);
    this.decide(w.userId, w.draftId, { action: 'reject', reason: r });
    this.edit(w.chatKey, w.botMessageId, 'Rifiutata.');
    this.edit(w.chatKey, w.origMessageId, `Bozza rifiutata da ${this.nameOf(w.userId)}: ${snippet(r, 120)}`);
    this.consumeSiblings(w.chatKey, w.origMessageId);
  }

  /** Una bozza decisa nell'app rende vecchi i pulsanti del gruppo (se l'ha decisa il bot, ha già sistemato tutto). */
  onDraftDecided(draftId: Id, status: string, byName: string): void {
    if (this.deciding) return;
    for (const a of this.actions.values()) {
      if ((a.kind !== 'draft_approve' && a.kind !== 'draft_reject') || a.draftId !== draftId || a.used)
        continue;
      this.consumeSiblings(a.chatKey, a.messageId);
      const m = this.chatFor(a.chatKey).messages.find((x) => x.messageId === a.messageId);
      if (!m) continue;
      m.text = `${m.text ?? ''}\nGià decisa nell’app: ${status === 'rejected' ? 'rifiutata' : 'approvata'} da ${byName}.`;
      m.buttons = [m.buttons[0] ?? []];
      m.editedAt = this.iso();
    }
    this.host.emit();
  }
}
