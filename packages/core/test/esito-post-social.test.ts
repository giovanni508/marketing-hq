import { describe, expect, it } from 'vitest';
import { type PlannerPost, plannerPost, socialPostVerdict } from '../src/index.ts';

/** Il post programmato è uscito davvero? (decisione 569) Conta ciò che risponde GoHighLevel. Dati inventati. */
const AT = '2027-01-12T17:00:00.000Z';
const after = (hours: number) => new Date(Date.parse(AT) + hours * 3_600_000);
const post = (status: string, over: Partial<PlannerPost> = {}): PlannerPost => ({
  status,
  platform: null,
  publishedAt: null,
  url: null,
  error: null,
  ...over,
});

describe('la risposta di GoHighLevel', () => {
  it('si legge in ogni forma in cui può arrivare', () => {
    const p = { status: 'Published', platform: 'Facebook', publishedAt: '2027-01-12T17:00:30Z' };
    const want = { status: 'published', platform: 'facebook', publishedAt: '2027-01-12T17:00:30.000Z' };
    for (const data of [p, { post: p }, { results: p }, { results: { post: p } }])
      expect(plannerPost(data)).toMatchObject(want);
  });

  it('senza uno stato non dice niente: non si inventa un esito', () => {
    for (const data of [null, 'published', [], {}, { post: {} }, { status: '  ' }, { status: 3 }])
      expect(plannerPost(data)).toBeNull();
  });

  it('un collegamento vale solo se è una pagina https, una data solo se è una data', () => {
    const url = (over: object) => plannerPost({ status: 'published', ...over })?.url;
    expect(url({ permalink: 'javascript:alert(1)', postUrl: 'https://www.instagram.com/p/x' })).toBe(
      'https://www.instagram.com/p/x',
    );
    expect(url({ link: 'http://esempio.it' })).toBeNull();
    expect(url({ link: 'non è un indirizzo' })).toBeNull();
    expect(plannerPost({ status: 'published', publishedAt: 'ieri' })?.publishedAt).toBeNull();
  });
});

describe('cosa vuol dire', () => {
  it('uscito e non riuscito si sanno subito', () => {
    expect(socialPostVerdict(post('published', { url: 'https://x.it' }), AT, after(0.3))).toMatchObject({
      outcome: 'published',
      url: 'https://x.it',
    });
    expect(socialPostVerdict(post('failed', { error: 'Token scaduto' }), AT, after(0.3))).toEqual({
      outcome: 'failed',
      reason: 'GoHighLevel risponde: Token scaduto',
    });
    expect(socialPostVerdict(post('failed'), AT, after(0.3))).toMatchObject({
      reason: expect.stringContaining('non dice perché'),
    });
    expect(socialPostVerdict(post('deleted'), AT, after(0.3))).toMatchObject({
      reason: expect.stringContaining('eliminato'),
    });
  });

  it('ancora programmato: si aspetta un giorno, poi non è uscito', () => {
    for (const status of ['scheduled', 'draft', 'in_review', 'in_progress']) {
      expect(socialPostVerdict(post(status), AT, after(23)), status).toEqual({ outcome: 'waiting' });
      expect(socialPostVerdict(post(status), AT, after(25)), status).toMatchObject({ outcome: 'failed' });
    }
    // uno stato mai visto si riporta com'è
    expect(socialPostVerdict(post('strano'), AT, after(25))).toMatchObject({
      reason: expect.stringContaining('«strano»'),
    });
  });
});
