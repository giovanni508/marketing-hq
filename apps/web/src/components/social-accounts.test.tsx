import {
  type AccountDiscovery,
  pickSocialAccounts,
  type RawSocialResult,
  sampleSocialResult,
  socialDiscoveryOf,
} from '@hq/core/browser';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { LinkedSocial } from '@/lib/social-accounts';
import { SocialAccountsView } from './social-accounts';

const all: LinkedSocial = {
  facebook: { externalId: 'finto_fb_x', name: 'Pagina di prova' },
  instagram: { externalId: 'finto_ig_x', name: 'Instagram di prova' },
  user: { externalId: 'finto_utente_agenzia', name: 'Utente di prova' },
};
const search = (over: Partial<AccountDiscovery>): AccountDiscovery => ({
  id: '00000000-0000-4000-8000-000000000001',
  workspaceId: '00000000-0000-4000-8000-000000000002',
  clientId: '00000000-0000-4000-8000-000000000003',
  requestedBy: '00000000-0000-4000-8000-0000000000a1',
  hints: { name: 'Cliente finto', website: null, keywords: [] },
  kind: 'social',
  phase: 'in_coda',
  ghl: null,
  meta: null,
  locationId: 'x',
  social: null,
  error: null,
  jobId: null,
  cancelRequestedAt: null,
  createdAt: '2026-12-23T10:00:00.000Z',
  updatedAt: '2026-12-23T10:00:00.000Z',
  finishedAt: null,
  ...over,
});
const done = (raw: Partial<RawSocialResult> = {}, linked: LinkedSocial = {}) =>
  search({
    phase: 'fatto',
    social: socialDiscoveryOf(pickSocialAccounts({ ...sampleSocialResult('x'), ...raw }, linked)),
  });
const page = (id: string, expired = false) => ({
  id,
  name: `Pagina ${id}`,
  platform: 'facebook',
  type: 'page',
  expired,
});

type Props = Parameters<typeof SocialAccountsView>[0];
const html = (over: Partial<Props> = {}) =>
  renderToStaticMarkup(
    <SocialAccountsView
      hasLocation
      canManage
      linked={{}}
      discovery={null}
      elapsedMs={0}
      busy={null}
      startError={null}
      linking={null}
      linkError={null}
      linkedNow={null}
      onStart={() => {}}
      onCancel={() => {}}
      onPick={() => {}}
      {...over}
    />,
  );
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('riga «Account social» del cliente', () => {
  it('senza Location: lo dice e non mostra il bottone', () => {
    const h = html({ hasLocation: false });
    expect(text(h)).toMatch(/Prima collega la Location GoHighLevel/);
    expect(h).not.toMatch(/<button/);
  });

  it('niente collegato: stato e bottone', () => {
    const t = text(html());
    expect(t).toMatch(/Account social Non collegati/);
    expect(t).toMatch(/Trova gli account social/);
  });

  it('tutto collegato: i nomi e «Cerca di nuovo»', () => {
    const t = text(html({ linked: all }));
    expect(t).toMatch(/Facebook: Pagina di prova.*Instagram: Instagram di prova.*Utente di prova/);
    expect(t).toMatch(/Cerca di nuovo/);
    expect(t).not.toMatch(/Trova gli account/);
  });

  it('chi non può gestire: vede lo stato, non bottoni né scelte', () => {
    const h = html({ canManage: false, discovery: done({ accounts: [page('a'), page('b')] }) });
    expect(h).not.toMatch(/<button|Pagina a/);
    expect(text(h)).toMatch(/Li collega il Capo/);
  });

  it('mentre cerca: due passi e «Annulla», senza il bottone di avvio', () => {
    const t = text(html({ discovery: search({ phase: 'cerco_social' }), elapsedMs: 4000 }));
    expect(t).toMatch(/Cerco la pagina Facebook, Instagram e l’utente dei post/);
    expect(t).toMatch(/Annulla/);
    expect(t).not.toMatch(/Meta Ads|Trova gli account social/);
  });

  it('due pagine: una scelta con «Usa» per ognuna', () => {
    const h = html({ discovery: done({ accounts: [page('a'), page('b')] }) });
    expect(h).toMatch(/aria-label="Usa Pagina a"/);
    expect(h).toMatch(/aria-label="Usa Pagina b"/);
    expect(text(h)).toMatch(/Ho trovato 2 pagine Facebook/);
    expect(text(h)).toMatch(/Collega l’account in GoHighLevel, Marketing, Pianificatore social/);
  });

  it('pagina scaduta: si vede, ma non si può usare', () => {
    const h = html({ discovery: done({ accounts: [page('a', true)] }) });
    expect(text(h)).toMatch(/Ricollegala in GoHighLevel/);
    expect(h).not.toMatch(/aria-label="Usa Pagina a"/);
  });

  it('utente già scelto: l’altro resta selezionabile sotto «Cambia utente dei post»', () => {
    const h = html({ linked: all, discovery: done({}, all) });
    expect(h).toMatch(/<details/);
    expect(text(h)).toMatch(/Cambia utente dei post.*In uso.*Secondo utente di prova/);
  });

  it('errori: ricerca fallita, avvio rifiutato, aggancio rifiutato', () => {
    const h = html({
      discovery: search({ phase: 'errore', error: 'Il tuo computer non risponde.' }),
      startError: 'Avvio rifiutato.',
      linkError: 'Questa pagina Facebook è già collegata a un altro cliente.',
    });
    expect(h.match(/role="alert"/g)).toHaveLength(3);
    expect(text(h)).toMatch(/Trova gli account social/);
  });

  it('regole di scrittura e telefono: bersagli da 44 px, testi che vanno a capo, niente punti medi o frecce', () => {
    for (const h of [
      html(),
      html({ hasLocation: false }),
      html({ linked: all, discovery: done({}, all) }),
      html({ discovery: done({ accounts: [page('a'), page('b')] }) }),
      html({ discovery: search({ phase: 'in_coda' }) }),
    ]) {
      expect(text(h)).not.toMatch(/ · |→|—/);
      expect(h).not.toMatch(/uppercase/);
      for (const b of h.match(/<button[^>]*>/g) ?? []) expect(b).toMatch(/max-md:h-11|h-11|min-h-11/);
      for (const s of h.match(/<summary[^>]*>/g) ?? []) expect(s).toMatch(/min-h-11/);
    }
  });
});
