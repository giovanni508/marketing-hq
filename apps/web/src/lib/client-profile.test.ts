import type { ClientProfileView } from '@hq/core/browser';
import { describe, expect, it } from 'vitest';
import { fullUrl } from './client-form.ts';
import {
  competitorsPatch,
  isEmptyField,
  newOfferRow,
  newPriceRow,
  offerRows,
  offersPatch,
  offerWhen,
  priceRows,
  pricesPatch,
  priceText,
  romeDay,
  servicesPatch,
  voicePatch,
} from './client-profile.ts';

const patchOf = (r: ReturnType<typeof voicePatch>) => {
  if (!r.ok) throw new Error(r.error);
  return r.patch;
};
const errorOf = (r: ReturnType<typeof voicePatch>) => (r.ok ? null : r.error);

describe('voci semplici', () => {
  it('il tono di voce vuoto svuota la voce, troppo lungo si ferma con una frase', () => {
    expect(patchOf(voicePatch('  diretto  '))).toEqual({ brandVoice: 'diretto' });
    expect(patchOf(voicePatch('   '))).toEqual({ brandVoice: null });
    expect(errorOf(voicePatch('x'.repeat(4001)))).toBe('Tono di voce troppo lungo (massimo 4000 caratteri).');
  });

  it('i servizi: uno per riga, senza pallini, righe vuote e doppioni', () => {
    expect(patchOf(servicesPatch('- Sala pesi\n\n• Yoga\r\nyoga\n  Pilates '))).toEqual({
      services: ['Sala pesi', 'Yoga', 'Pilates'],
    });
    expect(patchOf(servicesPatch(''))).toEqual({ services: [] });
    expect(errorOf(servicesPatch(`Yoga\n${'x'.repeat(201)}`))).toBe(
      'Riga 2: nome del servizio troppo lungo (massimo 200 caratteri).',
    );
  });
});

describe('listino', () => {
  const list = { lezione_di_prova: 'gratis', mensile: 59, open: { mattina: '39 €', sera: 49 } };

  it('salvato senza toccare niente resta identico, numeri e voci composte comprese', () => {
    expect(patchOf(pricesPatch(priceRows(list)))).toEqual({ priceList: list });
  });

  it('cambiare il prezzo tiene la chiave, cambiare il nome la cambia', () => {
    const rows = priceRows(list).map((r) =>
      r.key === 'mensile' ? { ...r, value: '62 €' } : r.key === 'open' ? { ...r, label: 'Fasce orarie' } : r,
    );
    expect(patchOf(pricesPatch(rows))).toEqual({
      priceList: { lezione_di_prova: 'gratis', mensile: '62 €', 'Fasce orarie': list.open },
    });
  });

  it('righe vuote ignorate, metà righe e doppioni spiegati', () => {
    expect(patchOf(pricesPatch([newPriceRow()]))).toEqual({ priceList: null });
    expect(errorOf(pricesPatch([{ ...newPriceRow(), label: 'Annuale' }]))).toBe(
      'Manca il prezzo di «Annuale».',
    );
    expect(errorOf(pricesPatch([{ ...newPriceRow(), value: '10 €' }]))).toBe(
      'Scrivi a cosa si riferisce il prezzo «10 €».',
    );
    expect(
      errorOf(
        pricesPatch([...priceRows(list), { ...newPriceRow(), label: 'Lezione di prova', value: '5 €' }]),
      ),
    ).toBe('«Lezione di prova» è nel listino due volte.');
  });

  it('le voci composte si leggono in chiaro, mai come codice', () => {
    expect(priceText(list.open)).toBe('mattina 39 €, sera 49');
    expect(priceText([1, true, null])).toBe('1, sì');
  });
});

describe('concorrenti', () => {
  it('aggiunge https:// al sito e lascia fuori quello vuoto', () => {
    expect(fullUrl('palestrafit.it')).toBe('https://palestrafit.it');
    expect(fullUrl('http://a.it')).toBe('http://a.it');
    expect(
      patchOf(
        competitorsPatch([
          { id: 'a', name: ' Fit ', website: 'palestrafit.it' },
          { id: 'b', name: 'Gym', website: '' },
          { id: 'c', name: '', website: '' },
        ]),
      ),
    ).toEqual({ competitors: [{ name: 'Fit', website: 'https://palestrafit.it' }, { name: 'Gym' }] });
  });

  it('un indirizzo che non è un sito si ferma e dice la riga', () => {
    expect(
      errorOf(
        competitorsPatch([
          { id: 'a', name: 'Fit', website: '' },
          { id: 'b', name: 'Gym', website: 'javascript:alert(1)' },
        ]),
      ),
    ).toBe('Riga 2: il sito deve iniziare con https://.');
  });
});

describe('offerte', () => {
  it('campi vuoti a null, righe vuote ignorate, senza titolo si ferma', () => {
    expect(patchOf(offersPatch([{ ...newOfferRow(), title: 'Prova' }, newOfferRow()]))).toEqual({
      offers: [{ title: 'Prova', price: null, endsOn: null, details: null }],
    });
    expect(errorOf(offersPatch([{ ...newOfferRow(), price: '69 €' }]))).toBe(
      'Riga 1: ogni offerta ha bisogno di un titolo.',
    );
  });

  it('rilette e risalvate restano uguali', () => {
    const offers = [{ title: 'Prova', price: '0 €', endsOn: '2027-01-31', details: 'solo nuovi' }];
    expect(patchOf(offersPatch(offerRows(offers)))).toEqual({ offers });
  });

  it('vale fino all’ultimo giorno compreso, con il giorno italiano', () => {
    const today = romeDay(new Date('2027-01-30T23:30:00Z'));
    expect(today).toBe('2027-01-31');
    expect(offerWhen({ endsOn: '2027-01-31' }, today)).toEqual({
      text: 'fino al 31 gennaio 2027',
      expired: false,
    });
    expect(offerWhen({ endsOn: '2027-01-30' }, today)?.text).toBe('scaduta il 30 gennaio 2027');
    expect(offerWhen({ endsOn: null }, today)).toBeNull();
  });
});

it('voci vuote', () => {
  const p: ClientProfileView = {
    clientId: 'c',
    brandVoice: ' ',
    services: [],
    priceList: {},
    competitors: [],
    offers: [],
    canEdit: true,
  };
  expect(isEmptyField(p, 'brandVoice') && isEmptyField(p, 'priceList') && isEmptyField(p, 'offers')).toBe(
    true,
  );
  expect(isEmptyField({ ...p, services: ['Yoga'] }, 'services')).toBe(false);
});
