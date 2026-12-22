import { describe, expect, it } from 'vitest';
import { countOf, draftFields, fieldGroups, labelOf, payloadView, textAt, withField } from './payload-view';

describe('contenuto di una bozza, da leggere', () => {
  it('le etichette sono parole, non nomi di campi', () => {
    expect(labelOf('nota_sotto_cta')).toBe('Nota sotto pulsante');
    expect(labelOf('prezzo_eur')).toBe('Prezzo');
    expect(labelOf('disponibilita')).toBe('Disponibilità');
    expect(labelOf('cta_meta')).toBe('Pulsante su Meta');
    expect(labelOf('smartList')).toBe('Smart list');
  });

  it('separa ciò che si dice in due parole, ciò che si apre e i codici', () => {
    const v = payloadView({
      sezioni: ['apertura', 'come funziona', 'prenota'],
      obiettivo: 'lead',
      durata_secondi: 30,
      sottotitoli: true,
      offerta: { nome: 'Trimestrale', prezzo_eur: 129, vuoto: null },
      calcoli: [{ dato: 'Prezzo al mese', calcolo: '129 / 3 = 43' }, { dato: 'Risparmio' }],
      adAccountId: 'act_1',
      mcp: { tool: 'x' },
    });
    expect(v.brief.map((r) => [r.label, r.node.t === 'testo' ? r.node.text : r.node.t])).toEqual([
      ['Sezioni', 'elenco'],
      ['Obiettivo', 'lead'],
      ['Durata', '30 secondi'],
      ['Sottotitoli', 'Sì'],
    ]);
    // prima i contenuti, poi ciò che li sostiene
    expect(v.parts.map((r) => r.label)).toEqual(['Mcp', 'Offerta', 'Calcoli']);
    expect(v.technical.map((r) => r.key)).toEqual(['adAccountId']);
    const [, offer, sums] = v.parts;
    expect(offer?.node).toMatchObject({ t: 'gruppo', rows: [{ label: 'Nome' }, { label: 'Prezzo' }] });
    expect(sums && countOf(sums.node)).toBe(2);
    expect(sums?.node).toMatchObject({
      t: 'schede',
      items: [{ title: 'Prezzo al mese' }, { title: 'Risparmio' }],
    });
    expect(payloadView({ mcp: {}, testo: 'Ciao' }, ['mcp', 'testo'])).toEqual({
      brief: [],
      parts: [],
      technical: [],
    });
  });

  it('una pagina HTML resta una pagina, un indirizzo resta un link, il resto non esplode', () => {
    const v = payloadView({ html_approvato: '<!DOCTYPE html><p>Ciao</p>', link: 'https://esempio.it/a' });
    expect(v.parts[0]?.node.t).toBe('pagina');
    expect(v.brief[0]?.node).toEqual({ t: 'link', url: 'https://esempio.it/a' });
    expect(payloadView(null)).toEqual({ brief: [], parts: [], technical: [] });
    expect(payloadView('solo testo').brief).toHaveLength(1);
  });
});

describe('nomi delle voci di un elenco', () => {
  it('usa il titolo che trova, senza ripeterlo tra le righe, e nasconde il codice', () => {
    const v = payloadView({
      sezioni: [{ id: 'hero', titolo: 'Dieci sedute', testo: 'Cinquanta minuti.' }],
      controllo_policy: [{ variante: 'V1', esito: 'conforme' }],
      righe: [{ valore: 3 }],
    });
    expect(
      v.parts.map((r) => (r.node.t === 'schede' ? r.node.items.map((i) => [i.title, i.rows.length]) : null)),
    ).toEqual([[['Dieci sedute', 1]], [['Voce 1', 1]], [['Variante V1', 1]]]);
  });
});

describe('modifica campo per campo', () => {
  const payload = {
    risposta: 'Grazie Marco, ti aspettiamo sabato.',
    commento: { autore: 'Marco', id: 'c1' },
    varianti: [{ id: 'V1', titolo: 'Parti ora', copy: 'Riga uno\nRiga due', prezzo_eur: 129 }],
    browser: { steps: [{ azione: 'scrivi', testo: 'Grazie Marco, ti aspettiamo sabato.' }] },
  };

  it('offre solo i testi, con il gruppo a cui appartengono', () => {
    expect(draftFields(payload).map((f) => [f.group, f.label, f.long])).toEqual([
      [null, 'Risposta', false],
      ['Commento', 'Autore', false],
      ['Varianti, Parti ora', 'Titolo', false],
      ['Varianti, Parti ora', 'Testo', true],
    ]);
  });

  it('lascia fuori prove, costanti e codici, e mette i contenuti prima dei dati di supporto', () => {
    const fields = draftFields({
      obiettivo: 'lead',
      offerta: { nome: 'Trimestrale', fonte: 'Listino' },
      calcoli: [{ dato: 'Al mese', calcolo: '129 / 3 = 43' }],
      varianti: [{ titolo: 'Parti ora', cta_meta: 'BOOK_NOW', formati: ['1:1', '9:16'] }],
    });
    expect(fieldGroups(fields).map((g) => [g.title, g.fields.map((f) => f.label)])).toEqual([
      [null, ['Obiettivo']],
      ['Varianti, Parti ora', ['Titolo', 'Formati, 1', 'Formati, 2']],
      ['Offerta', ['Nome']],
    ]);
    expect(textAt(payload, ['varianti', 0, 'titolo'])).toBe('Parti ora');
    expect(textAt(payload, ['varianti', 3, 'titolo'])).toBeNull();
  });

  it('cambia il testo anche dove verrà eseguito, e non tocca il resto', () => {
    const next = withField(payload, ['risposta'], 'Grazie Marco, a sabato!') as typeof payload;
    expect(next.risposta).toBe('Grazie Marco, a sabato!');
    expect(next.browser.steps[0]?.testo).toBe('Grazie Marco, a sabato!');
    expect(next.varianti).toEqual(payload.varianti);
    const one = withField(payload, ['varianti', 0, 'titolo'], 'Comincia oggi') as typeof payload;
    expect(one.varianti[0]).toMatchObject({ id: 'V1', titolo: 'Comincia oggi', prezzo_eur: 129 });
    expect(payload.varianti[0]?.titolo).toBe('Parti ora');
  });
});
