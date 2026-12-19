import type { MemberRole } from '@hq/core/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FixtureTelegram, type TelegramHost } from './fixture-telegram';
import type { TelegramPhoneSnapshot, TelegramSimChat } from './types';

const CAPO = 'u-capo';
const OP = 'u-operatore';
const VIEW = 'u-viewer';
const CLIENT = 'c-palestra';
const OTHER_CLIENT = 'c-altro';

function setup() {
  let t = Date.parse('2026-12-19T10:00:00.000Z');
  let me = CAPO;
  const roles: Record<string, MemberRole> = { [CAPO]: 'capo', [OP]: 'operatore', [VIEW]: 'viewer' };
  const names: Record<string, string> = {
    [CAPO]: 'Giovanni Rossi',
    [OP]: 'Olga Bruni',
    [VIEW]: 'Vera Gialli',
  };
  const drafts = new Map<
    string,
    { title: string; status: 'pending' | 'approved' | 'rejected'; reason?: string; spend: boolean }
  >();
  const host: TelegramHost = {
    now: () => new Date(t),
    me: () => ({ userId: me, displayName: names[me] as string, role: roles[me] as MemberRole }),
    members: () =>
      [CAPO, OP, VIEW].map((u) => ({
        userId: u,
        displayName: names[u] as string,
        role: roles[u] as MemberRole,
      })),
    client: (id) =>
      [CLIENT, OTHER_CLIENT].includes(id)
        ? { id, name: id === CLIENT ? 'Palestra Demo' : 'Altro Cliente' }
        : undefined,
    isAssigned: (u, c) => u === OP && c === CLIENT,
    createDraft: ({ title, spend }) => {
      const id = `d${drafts.size + 1}`;
      drafts.set(id, { title, status: 'pending', spend });
      return { id, title, requiresCapo: spend };
    },
    draftStatus: (id) => drafts.get(id)?.status ?? null,
    decideDraft: (_u, id, d) => {
      const x = drafts.get(id);
      if (!x) return;
      x.status = d.action === 'approve' ? 'approved' : 'rejected';
      if (d.action === 'reject') x.reason = d.reason;
    },
    emit: () => {},
  };
  const tg = new FixtureTelegram(host);
  return {
    tg,
    drafts,
    as: (u: string) => {
      me = u;
    },
    clock: (ms: number) => {
      t += ms;
    },
  };
}

type Env = ReturnType<typeof setup>;
const group = (p: TelegramPhoneSnapshot) => p.chats.find((c) => c.type !== 'private') as TelegramSimChat;
const botTexts = (c: TelegramSimChat) =>
  c.messages.filter((m) => m.from.kind === 'bot').map((m) => m.text ?? '');
const press = (e: Env, c: TelegramSimChat, label: string) => {
  const m = [...c.messages].reverse().find((x) => x.buttons.flat().some((b) => b.text === label));
  const b = m?.buttons.flat().find((x) => x.text === label);
  if (!m || !b?.callbackData) throw new Error(`pulsante «${label}» non trovato`);
  return e.tg.press({ chatId: c.chatId, messageId: m.messageId, callbackData: b.callbackData });
};

function linkAndGroup(e: Env) {
  const code = e.tg.createUserCode();
  const priv = e.tg.getPhone().chats[0] as TelegramSimChat;
  e.tg.send({ chatId: priv.chatId, text: code.command });
  const g = e.tg.newGroup({ title: 'Palestra - lavoro' });
  const gc = e.tg.createGroupCode(CLIENT);
  e.tg.send({ chatId: g.chatId, text: gc.command });
  return g;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('collegare persona e gruppo', () => {
  it('il codice vale 15 minuti, una volta sola, e fa comparire il collegamento', () => {
    const e = setup();
    const code = e.tg.createUserCode();
    expect(code.command).toBe(`/start ${code.code}`);
    expect(code.deepLink).toBe(`https://t.me/HqLabSalesBot?start=${code.code}`);
    expect(new Date(code.expiresAt).getTime() - Date.parse('2026-12-19T10:00:00.000Z')).toBe(15 * 60_000);
    const priv = e.tg.getPhone().chats[0] as TelegramSimChat;
    e.tg.send({ chatId: priv.chatId, text: code.command });
    expect(e.tg.getMyLink()).toMatchObject({ linked: true, telegramUsername: 'giovanni' });
    e.tg.send({ chatId: priv.chatId, text: code.command });
    expect(botTexts(e.tg.getPhone().chats[0] as TelegramSimChat).at(-1)).toBe('Codice non valido.');
  });

  it('un codice scaduto o sostituito non vale', () => {
    const e = setup();
    const old = e.tg.createUserCode();
    const fresh = e.tg.createUserCode();
    const priv = e.tg.getPhone().chats[0] as TelegramSimChat;
    e.tg.send({ chatId: priv.chatId, text: old.command });
    expect(e.tg.getMyLink().linked).toBe(false);
    e.clock(16 * 60_000);
    e.tg.send({ chatId: priv.chatId, text: fresh.command });
    expect(e.tg.getMyLink().linked).toBe(false);
    expect(botTexts(e.tg.getPhone().chats[0] as TelegramSimChat).at(-1)).toMatch(/scaduto/);
  });

  it('il Viewer non genera codici e un Operatore non collega gruppi', () => {
    const e = setup();
    e.as(VIEW);
    expect(() => e.tg.createUserCode()).toThrow(/Viewer/);
    expect(e.tg.getMyLink().canLink).toBe(false);
    e.as(OP);
    expect(() => e.tg.createGroupCode(CLIENT)).toThrow(/Capo o un Manager/);
  });

  it('/collega lega il gruppo al cliente e mostra tetto e notifiche di default', () => {
    const e = setup();
    linkAndGroup(e);
    const [g] = e.tg.listGroups(CLIENT);
    expect(g).toMatchObject({
      clientName: 'Palestra Demo',
      notify: 'orders',
      ordersPerHour: 10,
      canManage: true,
      isTopic: false,
    });
    expect(e.tg.listGroups('altro')).toEqual([]);
  });

  it('i gruppi si modificano e si scollegano solo da chi può; il tetto va da 1 a 60', () => {
    const e = setup();
    linkAndGroup(e);
    const id = (e.tg.listGroups()[0] as { id: string }).id;
    expect(e.tg.updateGroup(id, { notify: 'all', ordersPerHour: 5 })).toMatchObject({
      notify: 'all',
      ordersPerHour: 5,
    });
    expect(() => e.tg.updateGroup(id, { ordersPerHour: 0 })).toThrow(/1 a 60/);
    expect(() => e.tg.updateGroup(id, { ordersPerHour: 2.5 })).toThrow();
    e.as(OP);
    expect(() => e.tg.unlinkGroup(id)).toThrow(/Capo o un Manager/);
    e.as(CAPO);
    e.tg.unlinkGroup(id);
    expect(e.tg.listGroups()).toEqual([]);
  });

  it('il Capo scollega chiunque, gli altri vedono solo sé stessi', () => {
    const e = setup();
    for (const u of [CAPO, OP]) {
      e.as(u);
      const code = e.tg.createUserCode();
      e.tg.send({ chatId: (e.tg.getPhone().chats[0] as TelegramSimChat).chatId, text: code.command });
    }
    e.as(OP);
    expect(e.tg.listLinks().map((l) => l.userId)).toEqual([OP]);
    expect(() => e.tg.unlinkMember(CAPO)).toThrow(/Capo/);
    e.as(CAPO);
    expect(e.tg.listLinks()).toHaveLength(2);
    e.tg.unlinkMember(OP);
    expect(e.tg.listLinks().map((l) => l.userId)).toEqual([CAPO]);
  });
});

describe('dal vocale alla bozza', () => {
  it('vocale, Vai, stato in diretta che si modifica, bozze', () => {
    const e = setup();
    const g = linkAndGroup(e);
    e.tg.send({ chatId: g.chatId, voice: { seconds: 14, transcript: 'prepara gli annunci di Natale' } });
    let c = group(e.tg.getPhone());
    expect(botTexts(c).at(-1)).toBe('Sto ascoltando il vocale…');
    vi.advanceTimersByTime(2000);
    c = group(e.tg.getPhone());
    expect(botTexts(c).at(-1)).toBe(
      'Ho capito: «prepara gli annunci di Natale». Lo passo a Zeno per Palestra Demo?',
    );
    expect(c.messages.at(-1)?.editedAt).not.toBeNull();

    const after = press(e, c, 'Vai');
    c = group(after);
    expect(botTexts(c)).toContain('Partito: Zeno è al lavoro per Palestra Demo.');
    const status = c.messages.find((m) => m.text?.startsWith('Ordine di Giovanni Rossi per Palestra Demo'));
    expect(status?.buttons.flat().map((b) => b.url)).toEqual(['/live']);
    const before = status?.text;

    vi.advanceTimersByTime(10_000);
    c = group(e.tg.getPhone());
    const done = c.messages.find((m) => m.messageId === status?.messageId);
    expect(done?.text).not.toBe(before);
    expect(done?.text).toMatch(/Teo · fatto/);
    expect(done?.editedAt).not.toBeNull();
    const ready = botTexts(c).filter((t) => t.startsWith('Bozza pronta'));
    expect(ready).toHaveLength(2);
    // la spesa si approva solo nell'app: nessun Approva/Rifiuta
    const spend = c.messages.find((m) => m.text?.includes('2,50'));
    expect(spend?.text).toMatch(/solo nell’app/);
    expect(spend?.buttons.flat().map((b) => b.text)).toEqual(['Apri nell’app']);
    const plain = c.messages.find((m) => m.text?.startsWith('Bozza pronta: Da Telegram'));
    expect(plain?.buttons.flat().map((b) => b.text)).toEqual(['Apri nell’app', 'Approva', 'Rifiuta']);
  });

  it('Annulla chiude la proposta e Vai non si può premere due volte', () => {
    const e = setup();
    const g = linkAndGroup(e);
    e.tg.send({ chatId: g.chatId, text: '/ordine fai una cosa' });
    const c = group(e.tg.getPhone());
    press(e, c, 'Annulla');
    expect(botTexts(group(e.tg.getPhone())).at(-1)).toBe('Annullato da Giovanni Rossi.');
    expect(press(e, c, 'Vai').toast).toBe('Già usato.');
  });

  it('un messaggio inoltrato, le chiacchiere e i bot non diventano ordini', () => {
    const e = setup();
    const g = linkAndGroup(e);
    const n = group(e.tg.getPhone()).messages.length;
    e.tg.send({ chatId: g.chatId, text: '/ordine fai una cosa', forwarded: true });
    e.tg.send({ chatId: g.chatId, text: 'ci vediamo domani alle 9' });
    const c = group(e.tg.getPhone());
    expect(c.messages).toHaveLength(n + 2);
    expect(c.messages.some((m) => m.buttons.length)).toBe(false);
  });

  it('un gruppo non collegato a un cliente non fa partire nulla', () => {
    const e = setup();
    const g = e.tg.newGroup({ title: 'Senza cliente' });
    e.tg.send({ chatId: g.chatId, text: '/ordine ciao' });
    expect(botTexts(group(e.tg.getPhone())).at(-1)).toMatch(/non è collegato a un cliente/);
  });

  it('testo troppo lungo, vuoto, vocale troppo lungo e tetto orario', () => {
    const e = setup();
    const g = linkAndGroup(e);
    e.tg.send({ chatId: g.chatId, text: '/ordine' });
    expect(botTexts(group(e.tg.getPhone())).at(-1)).toBe('Scrivi cosa fare dopo /ordine.');
    e.tg.send({ chatId: g.chatId, text: `/ordine ${'a'.repeat(1001)}` });
    expect(botTexts(group(e.tg.getPhone())).at(-1)).toMatch(/troppo lungo/);
    e.tg.send({ chatId: g.chatId, voice: { seconds: 121, transcript: 'ciao' } });
    expect(botTexts(group(e.tg.getPhone())).at(-1)).toMatch(/Vocale troppo lungo/);
    const id = (e.tg.listGroups()[0] as { id: string }).id;
    e.tg.updateGroup(id, { ordersPerHour: 1 });
    e.tg.send({ chatId: g.chatId, text: '/ordine uno' });
    e.tg.send({ chatId: g.chatId, text: '/ordine due' });
    expect(botTexts(group(e.tg.getPhone())).at(-1)).toMatch(/Troppi ordini/);
  });

  it('una persona non collegata riceve il suggerimento, una sola volta', () => {
    const e = setup();
    const g = e.tg.newGroup({ title: 'G' });
    e.tg.send({ chatId: g.chatId, text: '/collega abc' });
    e.tg.send({ chatId: g.chatId, text: '/collega abc' });
    expect(botTexts(group(e.tg.getPhone())).filter((t) => t.startsWith('Non ti conosco'))).toHaveLength(1);
  });
});

describe('bozze dal gruppo', () => {
  function toDraft(e: Env) {
    const g = linkAndGroup(e);
    e.tg.send({ chatId: g.chatId, text: '/ordine annunci' });
    press(e, group(e.tg.getPhone()), 'Vai');
    vi.advanceTimersByTime(10_000);
    return group(e.tg.getPhone());
  }

  it('Approva chiede una seconda conferma e poi decide come la persona', () => {
    const e = setup();
    const c = toDraft(e);
    press(e, c, 'Approva');
    let now = group(e.tg.getPhone());
    expect(botTexts(now).at(-1)).toMatch(/^Sicuro di approvare «Da Telegram: annunci»\?/);
    expect(e.drafts.get('d1')?.status).toBe('pending');
    press(e, now, 'Sì, approva');
    now = group(e.tg.getPhone());
    expect(e.drafts.get('d1')?.status).toBe('approved');
    expect(botTexts(now)).toContain('Bozza approvata da Giovanni Rossi.');
  });

  it('Rifiuta vuole il motivo in risposta al messaggio del bot', () => {
    const e = setup();
    const c = toDraft(e);
    press(e, c, 'Rifiuta');
    const now = group(e.tg.getPhone());
    const ask = now.messages.at(-1);
    expect(ask?.text).toMatch(/Rispondi a questo messaggio con il motivo/);
    e.tg.send({ chatId: now.chatId, text: 'troppo generico', replyToMessageId: ask?.messageId ?? null });
    expect(e.drafts.get('d1')).toMatchObject({ status: 'rejected', reason: 'troppo generico' });
    expect(botTexts(group(e.tg.getPhone()))).toContain('Bozza rifiutata da Giovanni Rossi: troppo generico');
  });

  it('una bozza decisa nell’app rende vecchi i pulsanti', () => {
    const e = setup();
    const c = toDraft(e);
    const d = e.drafts.get('d1');
    if (d) d.status = 'approved';
    e.tg.onDraftDecided('d1', 'approved', 'Olga Bruni');
    const m = group(e.tg.getPhone()).messages.find((x) => x.text?.startsWith('Bozza pronta: Da Telegram'));
    expect(m?.text).toMatch(/Già decisa nell’app/);
    expect(m?.buttons.flat().map((b) => b.text)).toEqual(['Apri nell’app']);
    expect(press(e, c, 'Approva').toast).toBeTruthy();
  });

  it('chi non ha il ruolo non decide, e scollegare la persona spegne i suoi pulsanti', () => {
    const e = setup();
    const c = toDraft(e);
    e.as(OP);
    const code = e.tg.createUserCode();
    e.tg.send({ chatId: (e.tg.getPhone().chats[0] as TelegramSimChat).chatId, text: code.command });
    expect(press(e, c, 'Approva').toast).toMatch(/ruolo/);
    e.as(CAPO);
    e.tg.unlinkMy();
    expect(press(e, c, 'Approva').toast).toMatch(/Collega prima/);
  });
});

describe('telefono di un altro membro e avvisi', () => {
  it('«scrivi come» usa l’account finto della persona scelta', () => {
    const e = setup();
    const phone = e.tg.as(OP, () => e.tg.getPhone());
    expect(phone.me.firstName).toBe('Olga');
    expect(e.tg.getPhone().me.firstName).toBe('Giovanni');
    expect(() => e.tg.as('nessuno', () => e.tg.getPhone())).toThrow(/non trovata/i);
  });

  it('un vocale inoltrato non diventa mai un ordine', () => {
    const e = setup();
    const g = linkAndGroup(e);
    const n = group(e.tg.getPhone()).messages.length;
    e.tg.send({ chatId: g.chatId, voice: { seconds: 9, transcript: 'fai una cosa' }, forwarded: true });
    vi.advanceTimersByTime(3000);
    const c = group(e.tg.getPhone());
    expect(c.messages).toHaveLength(n + 1);
    expect(c.messages.at(-1)?.forwarded).toBe(true);
  });

  it('un tocco che non vale restituisce l’avviso e lascia tutto com’era', () => {
    const e = setup();
    const g = linkAndGroup(e);
    e.tg.send({ chatId: g.chatId, text: '/ordine uno' });
    const c = group(e.tg.getPhone());
    expect(press(e, c, 'Vai').toast).toBeNull();
    expect(press(e, c, 'Annulla').toast).toBe('Già usato.');
  });
});
