import { describe, expect, it } from 'vitest';
import {
  clientPlanMessage,
  type Draft,
  type DraftProgress,
  type SocialItemState,
  type SocialMonthInput,
  type SocialPlanItem,
  socialMonth,
} from '../src/index.ts';

/** Il calendario del mese nella scheda del cliente (decisione 566): a che punto è ogni uscita e cosa tocca fare. */
const NOW = new Date('2027-01-10T09:00:00Z');
const item = (ref: string, over: Partial<SocialPlanItem> = {}): SocialPlanItem =>
  ({
    ref,
    date: '2027-01-12',
    time: '18:00',
    channels: ['facebook', 'instagram'],
    format: 'post',
    theme: 'Dietro le quinte',
    copy: 'Vieni a provare.',
    hashtags: ['#palestra'],
    visualBrief: 'La sala al mattino',
    visualSource: 'new',
    ...over,
  }) as SocialPlanItem;
let n = 0;
const draft = (actionId: string, payload: object, over: Partial<Draft> = {}): Draft =>
  ({
    id: `d${++n}`,
    actionId,
    status: 'pending',
    title: 't',
    payload,
    decisionReason: null,
    executionResult: null,
    driveLinks: [],
    createdAt: new Date(NOW.getTime() + n * 1000).toISOString(),
    decidedAt: null,
    ...over,
  }) as unknown as Draft;
const post = (ref: string, over: Partial<Draft> = {}, p: object = {}) =>
  draft(
    'pubblica-post',
    {
      socialPlanId: 'p1',
      itemRef: ref,
      canali: ['facebook', 'instagram'],
      formato: 'post',
      scheduledAt: '2027-01-12T17:00:00.000Z',
      caption: 'Vieni a provare.',
      media: [{ driveFileId: 'f1', nome: 'a.png', tipo: 'image/png' }],
      ...p,
    },
    over,
  );
const visuals = (refs: string[], over: Partial<Draft> = {}) =>
  draft(
    'visual-e-caption',
    { socialPlanId: 'p1', contenuti: refs.map((itemRef) => ({ itemRef, formato: 'post' })) },
    over,
  );
const month = (over: Partial<SocialMonthInput> & { status?: string } = {}) => {
  const { status = 'production', ...rest } = over;
  return socialMonth({
    plan: { id: 'p1', status, period: '2027-01', clientNotes: 'Meno foto di gruppo' } as never,
    period: '2027-01',
    items: [item('a')],
    drafts: [],
    posts: [],
    accounts: { location: null, user: null, channels: { facebook: null, instagram: null } } as never,
    progress: () => null,
    working: new Set(),
    now: NOW,
    timeZone: 'Europe/Rome',
    ...rest,
  });
};
const state = (over: Parameters<typeof month>[0]): SocialItemState => month(over).items[0]!.state;

describe('il mese di social', () => {
  it('prima del sì del cliente le uscite sono solo previste, dopo mancano i file finché nessuno ci lavora', () => {
    expect(month({ status: 'client_review' })).toMatchObject({
      step: 'client',
      items: [{ state: 'planned' }],
    });
    expect(month()).toMatchObject({ step: 'produce', items: [{ state: 'missing' }] });
    expect(state({ working: new Set(['wanda-maximoff.visual-e-caption']) })).toBe('making');
    // i reel li fa Pia: Sole al lavoro non li prepara
    const reel = [item('a', { format: 'reel' })];
    expect(state({ items: reel, working: new Set(['wanda-maximoff.visual-e-caption']) })).toBe('missing');
    expect(state({ items: reel, working: new Set(['kara-danvers.produzione-reel']) })).toBe('making');
  });

  it('finché si discute si guarda la proposta che aspetta l’ok, con le parole del cliente', () => {
    const proposal = draft('piano-editoriale', {
      mese: '2027-01',
      uscite: [
        {
          itemRef: 'nuova',
          data_ora: '2027-01-20T18:00:00+01:00',
          canali: ['instagram'],
          formato: 'storia',
          rubrica: 'Domande',
          caption: 'Mattina o sera?',
          visual: { fonte: 'da-produrre' },
        },
      ],
    });
    const m = month({ status: 'client_changes_requested', drafts: [proposal] });
    expect(m).toMatchObject({
      step: 'approve_plan',
      planDraftId: proposal.id,
      clientNotes: 'Meno foto di gruppo',
      items: [{ ref: 'nuova', at: '2027-01-20T17:00:00.000Z' }],
    });
    expect(month({ status: 'client_changes_requested' }).step).toBe('write');
    expect(
      month({ status: 'client_changes_requested', working: new Set(['wanda-maximoff.piano-editoriale']) })
        .writing,
    ).toBe(true);
    // dopo il sì conta ciò che il cliente ha approvato, non una bozza rimasta indietro
    expect(month({ drafts: [proposal] }).items[0]?.ref).toBe('a');
  });

  it('immagini: da approvare, in preparazione, ferme con il motivo', () => {
    const d = visuals(['a']);
    expect(state({ drafts: [d] })).toBe('media_ok');
    const ok = { ...d, status: 'approved' } as Draft;
    const at = (p: DraftProgress) => month({ drafts: [ok], progress: () => p }).items[0];
    expect(at({ state: 'running', note: null })?.state).toBe('rendering');
    expect(at({ state: 'not_started', note: 'Il computer è spento' })).toMatchObject({
      state: 'media_failed',
      note: expect.stringContaining('Il computer è spento'),
    });
    // non si sa se sono state generate: prima si controlla, o si pagano due volte
    expect(at({ state: 'unverified', note: null })?.state).toBe('media_check');
    // rifiutate: si possono rifare, e si legge perché
    expect(
      month({ drafts: [{ ...d, status: 'rejected', decisionReason: 'Troppo scure' } as Draft] }).items[0],
    ).toMatchObject({ state: 'missing', note: 'Troppo scure' });
  });

  it('post: da approvare, fuori tempo, a mano, programmati', () => {
    expect(state({ drafts: [post('a')] })).toBe('post_ok');
    expect(state({ drafts: [post('a', {}, { scheduledAt: '2027-01-09T17:00:00.000Z' })] })).toBe('late');
    expect(state({ drafts: [post('a', { status: 'approved' })] })).toBe('by_hand');
    const done = month({ drafts: [post('a', { status: 'executed' })] });
    expect(done).toMatchObject({ step: 'done', items: [{ state: 'scheduled' }] });
    // rifiutato e rifatto: conta quello nuovo
    expect(state({ drafts: [post('a', { status: 'rejected' }), post('a')] })).toBe('post_ok');
    expect(state({ drafts: [post('a', { status: 'rejected' })] })).toBe('refused');
  });

  /** Le righe del calendario, una per canale, come le lascia il controllo dopo la data (decisione 569). */
  const row = (channel: 'facebook' | 'instagram', status: string, over: object = {}) =>
    ({
      itemRef: 'a',
      channel,
      status,
      externalId: 'ghl_1',
      publishedUrl: null,
      lastError: status === 'failed' ? 'Token scaduto' : null,
      ...over,
    }) as never;
  const sent = (hoursAgo: number) =>
    post(
      'a',
      { status: 'executed' },
      { scheduledAt: new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString() },
    );

  it('passata la data: in uscita, poi da verificare se nessuno ha potuto guardare', () => {
    const posts = [row('facebook', 'scheduled'), row('instagram', 'scheduled')];
    expect(month({ drafts: [sent(2)], posts })).toMatchObject({ step: 'done', items: [{ state: 'due' }] });
    expect(state({ drafts: [sent(35)], posts })).toBe('due');
    // non è finita: lo deve dire una persona
    expect(month({ drafts: [sent(37)], posts })).toMatchObject({
      step: 'publish',
      items: [{ state: 'unchecked' }],
    });
    // fatto a mano: HQ non ha niente da rileggere, lo chiede subito
    const hand = [row('facebook', 'scheduled', { externalId: null })];
    expect(state({ drafts: [sent(1)], posts: hand })).toBe('unchecked');
    expect(state({ drafts: [sent(-1)], posts: hand })).toBe('scheduled');
  });

  it('ogni post dice con quali account esce, solo per i canali che restano suoi', () => {
    const account = [
      { id: 'fb', canale: 'facebook', nome: 'Pagina finta' },
      { id: 'ig', canale: 'instagram', nome: 'ig.finto' },
    ];
    const names = (drafts: Draft[]) => month({ drafts }).items[0]?.posts.map((p) => p.accounts);
    expect(names([post('a', {}, { account })])).toEqual([['Pagina finta', 'ig.finto']]);
    expect(names([post('a')])).toEqual([[]]);
    expect(names([post('a', {}, { account, canali: ['instagram'] })])).toEqual([['ig.finto']]);
  });

  it('uscito su tutti i canali, o solo su alcuni: si legge dove manca e perché', () => {
    const url = 'https://www.facebook.com/p/1';
    const out = month({
      drafts: [sent(2)],
      posts: [row('facebook', 'published', { publishedUrl: url }), row('instagram', 'published')],
    });
    expect(out).toMatchObject({
      step: 'done',
      items: [{ state: 'published', posts: [{ url, missed: [] }] }],
    });
    const half = month({
      drafts: [sent(2)],
      posts: [row('facebook', 'published'), row('instagram', 'failed')],
    });
    expect(half).toMatchObject({
      step: 'publish',
      items: [{ state: 'not_published', posts: [{ missed: ['instagram'], note: 'Token scaduto' }] }],
    });
  });

  it('riprogrammato dove mancava: il canale è del post nuovo, a quello di prima resta ciò che è uscito', () => {
    const posts = [row('facebook', 'published'), row('instagram', 'failed')];
    const old = sent(2);
    const again = post('a', {}, { canali: ['instagram'] });
    const m = month({ drafts: [again, old], posts });
    expect(m.items[0]).toMatchObject({
      state: 'post_ok',
      posts: [
        { draftId: again.id, channels: ['instagram'], state: 'post_ok' },
        { channels: ['facebook'], state: 'published', missed: [] },
      ],
    });
    // rifiutato quello nuovo, torna «non uscito» quello vecchio
    const no = { ...again, status: 'rejected' } as Draft;
    expect(state({ drafts: [no, old], posts })).toBe('not_published');
    // rifatto su tutti e due i canali: di quello vecchio non resta niente da mostrare
    const all = month({
      drafts: [post('a'), old],
      posts: [row('facebook', 'failed'), row('instagram', 'failed')],
    });
    expect(all.items[0]?.posts).toHaveLength(1);
  });

  it('un post a mano si può programmare da solo quando arrivano gli account', () => {
    const accounts = {
      location: 'l',
      user: { id: 'u', nome: 'U' },
      channels: { facebook: { id: 'f' }, instagram: { id: 'i' } },
    } as never;
    expect(month({ drafts: [post('a')] }).canRelink).toBe(0);
    expect(month({ drafts: [post('a')], accounts }).canRelink).toBe(1);
    // approvato e già da pubblicare a mano: non si tocca
    expect(month({ drafts: [post('a', { status: 'approved' })], accounts }).canRelink).toBe(0);
  });

  it('il messaggio per il cliente è pronto da incollare', () => {
    const text = clientPlanMessage(
      month({
        status: 'client_review',
        items: [item('a'), item('b', { date: '2027-01-15', format: 'reel' })],
      }),
      { driveUrl: 'https://drive.google.com/x', timeZone: 'Europe/Rome' },
    );
    expect(text).toMatch(/^Ciao! Ecco il piano dei social di gennaio 2027: 2 uscite\./);
    expect(text).toContain(
      '1. martedì 12 gennaio alle 18:00: post su Facebook e Instagram\nVieni a provare.',
    );
    expect(text).toContain('Il piano completo è qui: https://drive.google.com/x');
  });
});
