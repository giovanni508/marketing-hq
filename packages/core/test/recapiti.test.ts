import { describe, expect, it } from 'vitest';
import { containsContactData, minimizePersonalData } from '../src/index.ts';

/** Recapiti tolti dai testi prima che arrivino a Claude (decisioni 247 e 548). Numeri e indirizzi sono inventati. */
const ridotto = (testo: string) => minimizePersonalData(testo).text;

describe('telefoni', () => {
  it.each([
    '300 5550127',
    '300 55 50 127',
    '300/5550127',
    '(300) 5550127',
    '300.555.01.27',
    '3005550127',
    '393005550127',
    '39 300 5550127',
    '+39 300 5550127',
    '(+39) 300 5550127',
    '0039 300 555 0127',
    '+41 91 555 01 27',
    '045 800 0000',
    '045/8000000',
    '(045) 8000000',
    '0458000000',
    '06 12 34 56 78',
    '06.12.34.56.78',
    '02-12345678',
    '+39 045 8000000',
  ])('%s', (numero) => {
    expect(ridotto(`Mi chiami al ${numero}, grazie`)).toBe('Mi chiami al [telefono], grazie');
    expect(ridotto(`tel.${numero}`)).not.toMatch(/\d{3}/);
    expect(containsContactData(numero)).toBe(true);
  });

  it('un numero dopo una data, un orario o un altro numero si toglie lo stesso', () => {
    expect(ridotto('Il 01/02/2026 300 5550127')).toBe('Il 01/02/2026 [telefono]');
    expect(ridotto('Il 01/02/2026 0458000000')).toBe('Il 01/02/2026 [telefono]');
    expect(ridotto('300 5550127 o 045 8000000')).toBe('[telefono] o [telefono]');
    expect(ridotto('+39 300 5550127 18:30')).toBe('[telefono] 18:30');
  });

  it.each([
    'Il 03/12/2026 alle 18:30',
    'Dal 01-02-2026 18:00',
    'Il 01/02/26 alle 9',
    'Il 30/12/2026 10:30 ci sono',
    'Siamo aperti 09.00-13.00 e 15.00-19.00',
    'Aperti 08.30 / 13.30',
    'Il trimestrale costa 129 euro, l’annuale 390',
    'Ordine INV-000042 del 2026',
    'Tra 300 e 350 euro',
    'Pagamento di 1.250,00 €',
    '2026-01-05T09:00:00',
  ])('non è un telefono: %s', (testo) => {
    expect(ridotto(testo)).toBe(testo);
  });
});

describe('indirizzi', () => {
  it.each([
    'via Roma 12',
    'via Roma, 12',
    'via Roma n. 12',
    'via Roma 12/B',
    'via Roma 12b',
    'Via dei Mille 5',
    'via 25 aprile 3',
    'via Roma al 12',
    'viale delle Medaglie d’Oro 41',
    'corso Vittorio Emanuele 12',
    'corso di Porta Romana 3',
    'corso garibaldi 12',
    'piazza S. Marco 1',
    'P.zza Duomo, 2',
    'largo Augusto 7',
    'strada provinciale 12',
  ])('%s', (indirizzo) => {
    expect(ridotto(`Abito in ${indirizzo}, vicino a voi`)).toBe('Abito in [indirizzo], vicino a voi');
  });

  it('il resto della frase non si perde', () => {
    expect(ridotto('Sono in via Roma 12 e vorrei provare')).toBe('Sono in [indirizzo] e vorrei provare');
    expect(ridotto('Il corso di pilates in via Roma 12 è pieno?')).toBe(
      'Il corso di pilates in [indirizzo] è pieno?',
    );
    expect(ridotto('Prenoto via email entro 3 giorni, abito in via Roma 12')).toBe(
      'Prenoto via email entro 3 giorni, abito in [indirizzo]',
    );
  });

  it.each([
    'Posso prenotare via WhatsApp per le 10?',
    'Vi scrivo via email 2 volte',
    'Avete posto nel corso delle 18?',
    'Il corso di pilates 19:30 è pieno?',
    'Il corso di yoga 3 è adatto a me?',
    'Un corso da 10 lezioni quanto costa?',
    'Il corso annuale 300 euro comprende la visita?',
    'Il corso funzionale 12 gennaio si fa?',
    'Il corso del 12 è confermato?',
    'Il tappeto è largo circa 2 metri',
  ])('non è un indirizzo: %s', (testo) => {
    expect(ridotto(testo)).toBe(testo);
  });
});
