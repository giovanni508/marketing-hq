import type { ClientProfileView } from '@hq/core/browser';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ProfileFields } from './client-profile.tsx';

const p: ClientProfileView = {
  clientId: 'c1',
  brandVoice: 'Diretto, dà del tu',
  services: ['Sala pesi', 'Yoga'],
  priceList: { lezione_di_prova: 'gratis', open: { mattina: '39 €' } },
  competitors: [
    { name: 'Fit Club', website: 'https://www.fitclub.it/' },
    { name: 'Gym', website: 'javascript:alert(1)' },
  ],
  offers: [
    { title: 'Promo vecchia', price: '49 €', endsOn: '2020-01-31', details: null },
    { title: 'Prova', price: null, endsOn: null, details: null },
  ],
  canEdit: true,
};
const html = (v: Partial<ClientProfileView> = {}) =>
  renderToStaticMarkup(
    <ProfileFields
      p={{ ...p, ...v }}
      description="Palestra di quartiere"
      today="2026-12-22"
      save={async () => {}}
    />,
  );

describe('profilo del cliente nella scheda', () => {
  it('mostra le voci in chiaro, con «Modifica» su ognuna', () => {
    const h = html();
    expect(h).toContain('Lezione di prova');
    expect(h).toContain('mattina 39 €');
    expect(h).not.toContain('{&quot;');
    expect(h.match(/>Modifica</g)).toHaveLength(5);
    expect(h).toContain('aria-label="Modifica: listino"');
  });

  it('un’offerta scaduta si vede che è scaduta, le altre no', () => {
    expect(html().match(/gli agenti non la usano più/g)).toHaveLength(1);
    expect(html()).toContain('scaduta il 31 gennaio 2020');
  });

  it('diventa un link solo un indirizzo web', () => {
    const h = html();
    expect(h).toContain('href="https://www.fitclub.it/"');
    expect(h).toContain('>fitclub.it<');
    expect(h).not.toContain('javascript:');
  });

  it('una voce vuota invita a scriverla; chi non può modificare non vede pulsanti', () => {
    expect(html({ services: [] })).toContain('aria-label="Scrivi: servizi"');
    const read = html({ canEdit: false, services: [] });
    expect(read).not.toContain('<button');
    expect(read).toContain('Le cambiano il Capo o il Manager del cliente.');
  });
});
