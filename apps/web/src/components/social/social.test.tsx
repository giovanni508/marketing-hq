import type { SocialItemState, SocialMonth, SocialMonthItem, SocialPostMedia } from '@hq/core/browser';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  accountNames,
  approvedPostsText,
  canChange,
  fileName,
  freeMonths,
  instantOf,
  localParts,
  matesOff,
  monthLine,
  openMonth,
  stepsOf,
  suits,
  todosOf,
} from '@/lib/social-mese';
import { FileChoice, ItemDetail } from './item-sheet';
import { type MonthActs, MonthView } from './month-view';
import { SocialReplies } from './replies';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const CAPO = { canLead: true, canPublish: true, canPrepare: true };
const MANAGER = { canLead: true, canPublish: false, canPrepare: true };
const OPERATORE = { canLead: false, canPublish: false, canPrepare: true };
const VIEWER = { canLead: false, canPublish: false, canPrepare: false };
const NOW = new Date('2026-12-23T10:00:00Z');

const POST_STATES: SocialItemState[] = [
  'post_ok',
  'late',
  'by_hand',
  'scheduling',
  'post_failed',
  'check',
  'scheduled',
  'due',
  'unchecked',
  'published',
  'not_published',
  'refused',
];
let n = 0;
function item(state: SocialItemState, over: Partial<SocialMonthItem> = {}): SocialMonthItem {
  n += 1;
  return {
    ref: `u${n}`,
    at: '2027-01-05T17:00:00.000Z',
    channels: ['facebook', 'instagram'],
    format: 'post',
    theme: `Tema ${n}`,
    caption: `Testo ${n}`,
    visualBrief: 'Una persona che si allena',
    fromClient: false,
    state,
    note: null,
    files: [],
    posts: POST_STATES.includes(state)
      ? [
          {
            draftId: `d${n}`,
            channels: ['facebook'],
            accounts: ['Pagina di prova'],
            missed: [],
            automatic: true,
            state,
            note: null,
            url: null,
          },
        ]
      : [],
    mediaDraftId: null,
    ...over,
  };
}
const month = (step: SocialMonth['step'], items: SocialMonthItem[] = [], over: Partial<SocialMonth> = {}) =>
  ({
    planId: 'p1',
    period: '2027-01',
    status: 'production',
    step,
    clientNotes: null,
    planDraftId: 'piano',
    writing: false,
    items,
    canRelink: 0,
    ...over,
  }) as SocialMonth;
const acts: MonthActs = {
  busy: null,
  write() {},
  approvePlan() {},
  answer() {},
  resume() {},
  approvePosts() {},
  confirmOut() {},
  openItem() {},
};
const html = (m: SocialMonth, can = CAPO, a = acts) =>
  renderToStaticMarkup(<MonthView month={m} can={can} acts={a} />);
const keys = (m: SocialMonth, can = CAPO) => todosOf(m, can).map((t) => [t.key, t.act?.type ?? null]);

describe('i passi del mese', () => {
  it('uno solo è adesso, quelli prima sono fatti', () => {
    expect(stepsOf('client').map((s) => s.state)).toEqual(['fatto', 'adesso', 'dopo', 'dopo']);
    expect(stepsOf('done').every((s) => s.state === 'fatto')).toBe(true);
  });
});

describe('cosa tocca fare', () => {
  it('il piano lo approva chi segue il cliente; gli altri leggono chi lo fa', () => {
    expect(keys(month('approve_plan'), MANAGER)).toEqual([['approve_plan', 'approve_plan']]);
    expect(keys(month('approve_plan'), OPERATORE)).toEqual([['approve_plan', null]]);
    expect(html(month('approve_plan'), OPERATORE)).toContain('Lo approva il Capo');
  });

  it('mentre Sole scrive non c’è niente da premere; se si è fermata la si fa ripartire', () => {
    expect(keys(month('write', [], { writing: true }))).toEqual([['write', null]]);
    expect(keys(month('write'))).toEqual([['write', 'write']]);
    expect(keys(month('write'), VIEWER)).toEqual([['write', null]]);
    const again = month('write', [], { clientNotes: 'Meno sconti' });
    expect(todosOf(again, CAPO)[0]?.text).toContain('modifiche del cliente');
    expect(html(again)).toContain('Meno sconti');
  });

  it('la risposta del cliente: messaggio da copiare, sì, modifiche', () => {
    const page = html(month('client', [item('planned')]));
    for (const t of ['Copia il messaggio', 'Il cliente ha detto sì', 'Vuole modifiche'])
      expect(page).toContain(t);
    expect(html(month('client'), OPERATORE)).not.toContain('Il cliente ha detto sì');
  });

  it('prima ciò che può causare un doppione, poi gli ok, in fondo ciò che va da solo', () => {
    const m = month('publish', [
      item('scheduling'),
      item('post_ok'),
      item('check'),
      item('missing'),
      item('media_ok', { mediaDraftId: 'm1' }),
      item('late'),
    ]);
    expect(keys(m)).toEqual([
      ['check', 'drafts'],
      ['late', 'item'],
      ['post_ok', 'approve_posts'],
      ['media_ok', 'drafts'],
      ['resume', 'resume'],
      ['scheduling', null],
    ]);
    // un pulsante solo in ambra: la prima cosa da fare
    expect(html(m).match(/bg-signal text-signal-ink/g)).toHaveLength(1);
  });

  it('un Manager fa ripartire ciò che è fermo, ma gli ok ai post restano al Capo', () => {
    const m = month('publish', [item('post_ok'), item('missing')]);
    expect(keys(m, MANAGER)).toEqual([
      ['resume', 'resume'],
      ['post_ok', null],
    ]);
    expect(html(m, MANAGER)).not.toContain('Approva il post');
  });

  it('chi è spento si accende con lo stesso pulsante; chi non può legge chi lo fa', () => {
    const agents = [
      { entry: { slug: 'wanda-maximoff' }, enabled: true },
      { entry: { slug: 'kara-danvers' }, enabled: false },
      { entry: { slug: 'tony-stark' }, enabled: false },
    ];
    const off = matesOff(agents);
    expect(off.map((x) => x.name)).toEqual(['Pia']);
    const m = month('produce', [item('missing', { format: 'reel' })]);
    const on = { ...CAPO, off, canTurnOn: true };
    expect(todosOf(m, on)[0]).toMatchObject({
      detail: 'Pia è spenta per questo cliente.',
      act: { type: 'resume', turnOn: off },
    });
    expect(html(m, on)).toContain('Accendi Pia e riprendi');
    const [asleep] = todosOf(m, { ...OPERATORE, off, canTurnOn: false });
    expect(asleep).toMatchObject({ act: null });
    expect(asleep?.detail).toContain('la accende il Capo');
    // le immagini mancano per un altro motivo: quelle ripartono lo stesso
    const both = month('produce', [item('missing', { format: 'reel' }), item('missing')]);
    expect(todosOf(both, { ...OPERATORE, off })[0]?.act).toEqual({ type: 'resume', turnOn: [] });
    // Pia serve solo per i reel
    expect(todosOf(month('produce', [item('missing')]), on)[0]?.act).toEqual({ type: 'resume', turnOn: [] });
  });

  it('se è spenta Sole, il piano si fa scrivere accendendola', () => {
    const off = matesOff([{ entry: { slug: 'wanda-maximoff' }, enabled: false }]);
    expect(html(month('write'), { ...CAPO, off, canTurnOn: true } as typeof CAPO)).toContain(
      'Accendi Sole e falle scrivere il piano',
    );
    expect(todosOf(month('write'), { ...OPERATORE, off })[0]?.act).toBeNull();
  });

  it('file di cui non si sa niente: si controlla prima di rifarli', () => {
    const [t] = todosOf(month('produce', [item('media_check', { mediaDraftId: 'm1' })]), CAPO);
    expect(t).toMatchObject({ act: { type: 'drafts', draftIds: ['m1'] } });
    expect(t?.detail).toContain('non pagarli due volte');
  });

  it('i file di HQ si leggono dal giorno in cui escono, quelli del cliente con il loro nome', () => {
    expect(fileName('2026-12-23_wanda-maximoff_Post 03-01 18.00 immagine 2 f31e26.png')).toBe(
      'Post 03-01 18.00 immagine 2',
    );
    expect(fileName('sala pesi.jpg')).toBe('sala pesi.jpg');
  });

  it('dice chi sta preparando: Pia i reel, Sole il resto', () => {
    const text = (...i: SocialMonthItem[]) => todosOf(month('produce', i), CAPO)[0]?.text;
    const reel = item('making', { format: 'reel' });
    expect(text(item('making'), item('making'))).toBe('Sole prepara 2 uscite.');
    expect(text(reel)).toBe('Pia prepara un’uscita.');
    expect(text(reel, item('making'))).toBe('Sole e Pia preparano 2 uscite.');
  });

  it('le stesse immagini di più uscite si approvano una volta sola', () => {
    const m = month('produce', [
      item('media_ok', { mediaDraftId: 'm1' }),
      item('media_ok', { mediaDraftId: 'm1' }),
      item('media_ok', { mediaDraftId: 'm2', format: 'reel' }),
    ]);
    const [t] = todosOf(m, CAPO);
    expect(t?.text).toBe('Immagini e reel di 3 uscite aspettano l’ok.');
    expect(t?.act).toMatchObject({ draftIds: ['m1', 'm2'] });
  });

  it('dice prima dell’ok se i post vanno pubblicati a mano', () => {
    const hand = item('post_ok');
    for (const p of hand.posts) p.automatic = false;
    expect(todosOf(month('publish', [hand]), CAPO)[0]?.detail).toContain('Mancano gli account social');
    expect(todosOf(month('publish', [hand, item('post_ok')]), CAPO)[0]?.detail).toContain(
      'uno va pubblicato a mano',
    );
  });

  it('un’uscita dice con quale account esce: quello dei suoi post, o quello collegato adesso', () => {
    const ig = { service: 'ghl', kind: 'instagram', externalId: 'x', label: 'palestra.prova' } as never;
    const plan = item('planned', { channels: ['facebook', 'instagram'] });
    expect(accountNames(plan, [ig])).toEqual(['palestra.prova']);
    expect(accountNames(plan, [])).toEqual([]);
    // il post è già scritto con la sua pagina: se dopo si cambia account, lui resta com'è
    expect(accountNames(item('post_ok'), [ig])).toEqual(['Pagina di prova']);
  });

  it('gli account arrivati dopo: li usa chi può rifare i post', () => {
    const m = month('publish', [item('scheduled')], { canRelink: 2 });
    expect(todosOf(m, CAPO)[0]?.text).toBe('Ora 2 post si possono programmare da soli.');
    expect(keys(m, MANAGER)).toEqual([['done', null]]);
  });

  it('passata la data HQ controlla da sé; dove non può lo chiede, con un tocco per tutti', () => {
    expect(todosOf(month('done', [item('published'), item('due')]), CAPO)).toMatchObject([
      { key: 'done', act: null, text: expect.stringContaining('HQ controlla da solo') },
    ]);
    const m = month('publish', [item('unchecked'), item('unchecked'), item('scheduled')]);
    const ids = m.items.slice(0, 2).map((i) => i.posts[0]?.draftId);
    expect(todosOf(m, MANAGER)[0]).toMatchObject({
      key: 'unchecked',
      text: '2 post sono usciti?',
      act: { type: 'confirm_out', draftIds: ids },
    });
    expect(html(m, MANAGER)).toContain('Sì, sono usciti tutti');
    expect(keys(m, OPERATORE)[0]).toEqual(['unchecked', null]);
    expect(html(m, OPERATORE)).toContain('Lo segna chi segue questo cliente');
    expect(html(month('publish', [item('unchecked')]))).toContain('Sì, è uscito');
  });

  it('un post non uscito si apre: dentro c’è il motivo e la data nuova', () => {
    const m = month('publish', [item('not_published')]);
    expect(todosOf(m, CAPO)[0]).toMatchObject({ key: 'not_published', act: { type: 'item' } });
  });

  it('a mese finito lo dice e basta', () => {
    expect(todosOf(month('done', [item('published')]), CAPO)[0]?.text).toBe(
      'I post di questo mese sono usciti.',
    );
    const m = month('done', [item('scheduled'), item('published')]);
    expect(todosOf(m, CAPO)).toMatchObject([{ key: 'done', tone: 'ok', act: null }]);
    expect(monthLine(m)).toBe('2 uscite, una pubblicata, una programmata');
    expect(monthLine(month('publish', [item('published'), item('not_published')]))).toBe(
      '2 uscite, una pubblicata, una non uscita',
    );
  });
});

describe('cambiare un’uscita', () => {
  it('prima del sì del cliente no, dopo sì; un post già fatto solo il Capo; uno programmato nessuno', () => {
    const can = (s: SocialItemState, who = CAPO, step: SocialMonth['step'] = 'publish') =>
      canChange(item(s), month(step), who);
    expect(can('planned', CAPO, 'client')).toBe(false);
    expect(can('missing', MANAGER)).toBe(true);
    expect(can('missing', OPERATORE)).toBe(false);
    expect(can('post_ok', MANAGER)).toBe(false);
    expect(can('post_ok')).toBe(true);
    expect(can('late')).toBe(true);
    for (const s of ['scheduled', 'check', 'scheduling', 'due', 'unchecked', 'published'] as const)
      expect(can(s)).toBe(false);
    // non è uscito: con una data nuova si riprogramma
    expect(can('not_published')).toBe(true);
    expect(can('not_published', MANAGER)).toBe(false);
    expect(can('refused')).toBe(true);
  });

  it('giorno e ora sono quelli di Roma, anche con l’ora legale', () => {
    expect(localParts('2027-01-05T17:00:00Z')).toEqual({ day: '2027-01-05', time: '18:00' });
    expect(instantOf('2027-01-05', '18:00')).toBe('2027-01-05T17:00:00.000Z');
    expect(instantOf('2027-07-05', '18:00')).toBe('2027-07-05T16:00:00.000Z');
    for (const [d, t] of [
      ['', '18:00'],
      ['2027-13-45', '18:00'],
      ['2027-01-05', ''],
    ] as const)
      expect(instantOf(d, t)).toBeNull();
  });

  it('i file proposti sono quelli adatti al formato', () => {
    const files: SocialPostMedia[] = [
      { driveFileId: 'a', nome: 'foto.jpg', tipo: 'image/jpeg' },
      { driveFileId: 'b', nome: 'clip.mp4', tipo: 'video/mp4' },
    ];
    const fit = (format: SocialMonthItem['format']) =>
      files.filter((f) => suits({ format }, f)).map((f) => f.driveFileId);
    expect([fit('post'), fit('reel'), fit('story')]).toEqual([['a'], ['b'], ['a', 'b']]);
    const list = (format: SocialMonthItem['format'], of = files) =>
      renderToStaticMarkup(
        <FileChoice item={item('missing', { format })} files={of} picked={[]} onPick={() => {}} />,
      );
    expect(list('carousel')).toContain('type="checkbox"');
    expect(list('reel')).toContain('type="radio"');
    expect(list('reel', files.slice(0, 1))).toContain('nessun video MP4');
  });

  const detail = (i: SocialMonthItem, who = CAPO, step: SocialMonth['step'] = 'publish') =>
    renderToStaticMarkup(
      <ItemDetail
        item={i}
        month={month(step)}
        can={who}
        busy={null}
        onApprove={() => {}}
        onChange={() => {}}
        onConfirm={() => {}}
        loadFiles={async () => []}
      />,
    );
  it('una data passata non si ripropone, e il modulo chiede quella nuova', () => {
    const page = detail(item('late', { files: [{ driveFileId: 'a', nome: 'a.jpg', tipo: 'image/jpeg' }] }));
    expect(page).toContain('Scegli una data nuova');
    expect(page).not.toContain('value="2027-01-05"');
  });
  it('è uscito? lo dice chi segue il cliente; se non è uscito si sceglie una data nuova', () => {
    const ask = detail(item('unchecked'), MANAGER);
    for (const t of ['È uscito?', 'Non è uscito', 'guarda sulla pagina del cliente'])
      expect(ask).toContain(t);
    expect(ask).not.toContain('Scegli una data nuova');
    expect(detail(item('unchecked'), OPERATORE)).not.toContain('Non è uscito');
    expect(detail(item('scheduled'))).not.toContain('Non è uscito');
    const missed = detail(item('not_published', { note: 'Token scaduto' }));
    // nell'ordine: perché, la data nuova, il caso già sistemato
    const order = ['Token scaduto', 'Scegli una data nuova', 'Sì, ora è uscito'].map((t) =>
      missed.indexOf(t),
    );
    expect(order.every((at, i) => at > (order[i - 1] ?? 0))).toBe(true);
    // chi non può pubblicare può comunque dire che adesso c'è
    const manager = detail(item('not_published'), MANAGER);
    expect(manager).toContain('Sì, ora è uscito');
    expect(manager).not.toContain('Scegli una data nuova');
  });
  it('un post a mano dà testo e passi; il motivo di un blocco si legge', () => {
    const page = detail(item('by_hand', { note: 'Manca l’account Instagram' }));
    expect(page).toContain('Copia il testo');
    expect(page).toContain('Vedi i passi e segna come fatto');
    expect(page).toContain('Manca l’account Instagram');
  });
  it('chi non può approvare non vede il pulsante', () => {
    expect(detail(item('post_ok'))).toContain('Approva il post');
    expect(detail(item('post_ok'), MANAGER)).not.toContain('Approva il post');
  });
});

describe('mesi', () => {
  it('si apre quello chiesto, se no quello in cui tocca a chi guarda', () => {
    const done = month('done', [item('scheduled')], { period: '2026-12' });
    const todo = month('approve_plan', [], { period: '2027-01' });
    const view = { months: [done, todo], accounts: [], next: null, computerOn: true, ...CAPO };
    expect(openMonth(view, null, NOW)?.period).toBe('2027-01');
    expect(openMonth(view, '2026-12', NOW)?.period).toBe('2026-12');
    expect(openMonth({ ...view, ...VIEWER }, null, NOW)?.period).toBe('2026-12');
    expect(openMonth({ ...view, months: [] }, null, NOW)).toBeNull();
  });
  it('un piano nuovo si chiede solo per i mesi liberi', () => {
    const f = freeMonths([month('done', [], { period: '2027-01' })], NOW);
    expect(f.months).toEqual(['2026-12', '2027-02', '2027-03']);
    // dicembre è quasi finito: si propone il primo mese libero dopo
    expect(f.suggested).toBe('2027-02');
  });
});

it('dopo tanti ok si legge quanti sono passati e perché gli altri no', () => {
  expect(approvedPostsText(3, [])).toEqual({ ok: true, message: '3 post approvati.' });
  expect(approvedPostsText(1, ['La data è passata.'])).toEqual({
    ok: false,
    message: 'Post approvato. Uno non è passato: La data è passata.',
  });
});

it('in «Da fare» il piano dal cliente porta alla scheda giusta', () => {
  const reply = { planId: 'p', period: '2027-01', client: { id: 'c', slug: 'palestra', name: 'Palestra' } };
  const page = renderToStaticMarkup(<SocialReplies list={[reply]} />);
  expect(page).toContain('/clienti/palestra?scheda=social&amp;mese=2027-01');
  expect(renderToStaticMarkup(<SocialReplies list={[]} />)).toBe('');
});
