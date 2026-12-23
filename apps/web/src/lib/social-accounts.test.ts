import { pickSocialAccounts, sampleSocialResult, socialDiscoveryOf } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { explainCreateError } from './client-form';
import { type LinkedSocial, socialChoices, socialNotes, socialSummary } from './social-accounts';

const fb = { externalId: 'finto_fb', name: 'Pagina di prova' };
const ig = { externalId: 'finto_ig', name: 'Instagram di prova' };
const user = { externalId: 'finto_utente_agenzia', name: 'Utente di prova' };
const page = (id: string, expired = false) => ({
  id,
  name: `Pagina ${id}`,
  platform: 'facebook',
  type: 'page',
  expired,
});
const found = (accounts: ReturnType<typeof page>[], linked: LinkedSocial = {}) =>
  socialDiscoveryOf(pickSocialAccounts({ ...sampleSocialResult('x'), accounts }, linked));

describe('account social: cosa dice la scheda del cliente', () => {
  it('stato: niente, in parte, tutto', () => {
    expect(socialSummary({})).toEqual({
      light: 'grey',
      lines: ['Non collegati. I post approvati non si possono programmare.'],
    });
    expect(socialSummary({ facebook: fb })).toEqual({
      light: 'yellow',
      lines: ['Facebook: Pagina di prova', 'Manca l’account Instagram e l’utente dei post.'],
    });
    const all = socialSummary({ facebook: fb, instagram: { ...ig, name: null }, user });
    expect(all).toEqual({
      light: 'green',
      lines: ['Facebook: Pagina di prova', 'Instagram: finto_ig', 'Programma i post: Utente di prova'],
    });
  });

  it('due pagine: resta una scelta da fare, e l’avviso sparisce quando è fatta', () => {
    const d = found([page('a'), page('b')]);
    expect(socialNotes(d, {})[0]).toMatch(/Ho trovato 2 pagine Facebook/);
    expect(socialChoices(d, {})[0]).toMatchObject({ kind: 'facebook', current: null });
    const linked = { facebook: { externalId: 'b', name: 'Pagina b' } };
    expect(socialNotes(d, linked).join()).not.toMatch(/pagine Facebook/);
    expect(socialChoices(d, linked)[0]).toMatchObject({ kind: 'facebook', current: 'b' });
  });

  it('una sola pagina collegata da sola: nessun avviso, anche se la scheda non l’ha ancora riletta', () => {
    const d = found([page('a')]);
    expect(socialNotes(d, {}).join()).not.toMatch(/pagina/);
    expect(socialChoices(d, {}).map((c) => c.kind)).toEqual(['user']);
  });

  it('pagina in uso scaduta: avviso, e se ce n’è un’altra si può scegliere', () => {
    const linked = { facebook: { externalId: 'a', name: 'Pagina a' } };
    expect(socialNotes(found([page('a', true)], linked), linked)[0]).toMatch(/scaduto/);
    expect(socialChoices(found([page('a', true)], linked), linked).map((c) => c.kind)).toEqual(['user']);
    expect(socialChoices(found([page('a', true), page('b')], linked), linked)[0]).toMatchObject({
      kind: 'facebook',
      current: null,
    });
  });

  it('GoHighLevel da ricollegare: la frase è una sola', () => {
    const d = socialDiscoveryOf(
      pickSocialAccounts({ status: 'needs_auth', accounts: null, users: null }, {}),
    );
    expect(socialNotes(d, {})).toHaveLength(1);
    expect(socialChoices(d, {})).toEqual([]);
  });

  it('account Meta già di un altro cliente: il modulo lo riconosce scritto in entrambi i modi', () => {
    for (const w of ['collegata', 'collegato'])
      expect(explainCreateError(`Questo account Meta è già ${w} a un'altra agenzia`).field).toBe(
        'metaAdAccount',
      );
  });
});
